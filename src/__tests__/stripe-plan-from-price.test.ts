import { afterAll, describe, expect, it, vi } from "vitest";
import { createHmac } from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import {
  buildStripePriceIndex,
  resolvePlanFromSubscription,
  subscriptionPriceIds,
} from "@/lib/billing/stripe-plan";
import { createSqliteFleetStorage } from "@/lib/edge/fleet-persistent-store.server";
import { processStripeWebhookRequest } from "@/routes/api/public/stripe.webhook";

const PRICE_ENV = {
  VITE_STRIPE_PRICE_BASIC_MONTHLY: "price_basic_m",
  VITE_STRIPE_PRICE_PRO_MONTHLY: "price_pro_m",
  VITE_STRIPE_PRICE_PRO_YEARLY: "price_pro_y",
  VITE_STRIPE_PRICE_PREMIUM_MONTHLY: "price_premium_m",
};

function subscription(priceIds: string[], extra: Record<string, unknown> = {}) {
  return {
    id: "sub_1",
    status: "active",
    metadata: { tenant_id: "tenant_1", plan: "premium" },
    items: { data: priceIds.map((id) => ({ price: { id } })) },
    ...extra,
  };
}

describe("plano derivado do price.id (puro)", () => {
  const index = buildStripePriceIndex(PRICE_ENV);

  it("mapeia cada preço configurado para plano e intervalo", () => {
    expect(index.get("price_pro_y")).toEqual({
      plan: "pro",
      interval: "yearly",
      priceId: "price_pro_y",
    });
    expect(index.size).toBe(4);
  });

  it("ignora vazios e descarta id ambíguo configurado para dois planos", () => {
    const idx = buildStripePriceIndex({
      VITE_STRIPE_PRICE_BASIC_MONTHLY: "price_same",
      VITE_STRIPE_PRICE_PRO_MONTHLY: "price_same",
      VITE_STRIPE_PRICE_PREMIUM_MONTHLY: "  ",
    });
    expect(idx.size).toBe(0);
  });

  it("metadata.plan NÃO decide: vale o preço cobrado", () => {
    const r = resolvePlanFromSubscription(subscription(["price_basic_m"]), index);
    expect(r).toMatchObject({ ok: true, match: { plan: "basic" } });
  });

  it("item que não é plano (usuário extra) é ignorado", () => {
    const r = resolvePlanFromSubscription(subscription(["price_seat", "price_pro_m"]), index);
    expect(r).toMatchObject({ ok: true, match: { plan: "pro" } });
  });

  it("preço desconhecido, sem itens ou dois planos não liberam nada", () => {
    expect(resolvePlanFromSubscription(subscription(["price_x"]), index)).toMatchObject({
      ok: false,
      reason: "unknown_price",
    });
    expect(resolvePlanFromSubscription(subscription([]), index)).toMatchObject({
      ok: false,
      reason: "no_items",
    });
    expect(
      resolvePlanFromSubscription(subscription(["price_basic_m", "price_premium_m"]), index),
    ).toMatchObject({ ok: false, reason: "multiple_plans" });
    expect(subscriptionPriceIds(null)).toEqual([]);
    expect(subscriptionPriceIds({ items: { data: [{ price: "price_pro_m" }, 3] } })).toEqual([
      "price_pro_m",
    ]);
  });
});

// ── Webhook ponta a ponta (assinatura HMAC real, banco falso) ─────────────────

const TMP_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "eletricai-stripe-plan-"));
afterAll(() => fs.rmSync(TMP_DIR, { recursive: true, force: true }));
const SECRET = "whsec_test_stripe_plan";

interface Write {
  table: string;
  op: "update" | "upsert";
  row: Record<string, unknown>;
}

function fakeAdmin() {
  const writes: Write[] = [];
  const events = new Set<string>();
  const admin = {
    from: (table: string) => ({
      insert: async (row: Record<string, unknown>) => {
        const key = String(row.event_id ?? "");
        if (events.has(key)) return { error: { code: "23505", message: "duplicate key" } };
        events.add(key);
        return { error: null };
      },
      update: (row: Record<string, unknown>) => ({
        eq: async () => {
          writes.push({ table, op: "update", row });
          return { error: null };
        },
      }),
      upsert: async (row: Record<string, unknown>) => {
        writes.push({ table, op: "upsert", row });
        return { error: null };
      },
      delete: () => ({ eq: async () => ({ error: null }) }),
    }),
  };
  return { admin, writes };
}

let seq = 0;
async function send(type: string, object: Record<string, unknown>) {
  const { admin, writes } = fakeAdmin();
  const payload = JSON.stringify({ id: `evt_plan_${++seq}`, type, data: { object } });
  const t = Math.floor(Date.now() / 1000);
  const v1 = createHmac("sha256", SECRET).update(`${t}.${payload}`).digest("hex");
  const res = await processStripeWebhookRequest(
    new Request("https://eletricai.test/api/public/stripe/webhook", {
      method: "POST",
      headers: { "content-type": "application/json", "stripe-signature": `t=${t},v1=${v1}` },
      body: payload,
    }),
    {
      adminClient: admin as never,
      store: createSqliteFleetStorage(path.join(TMP_DIR, `ledger-${seq}.sqlite`)),
      webhookSecret: SECRET,
      priceEnv: PRICE_ENV,
    },
  );
  return { status: res.status, writes };
}

function tenantUpdate(writes: Write[]) {
  return writes.find((w) => w.table === "tenants" && w.op === "update")?.row;
}

describe("webhook Stripe — plano pelo preço", () => {
  it("checkout concluído grava cliente/assinatura mas NÃO o plano (nem padrão 'pro')", async () => {
    const { status, writes } = await send("checkout.session.completed", {
      client_reference_id: "tenant_1",
      metadata: { tenant_id: "tenant_1", plan: "premium" },
      customer: "cus_1",
      subscription: "sub_1",
    });
    expect(status).toBe(200);
    const row = tenantUpdate(writes);
    expect(row).toMatchObject({ stripe_customer_id: "cus_1", stripe_subscription_id: "sub_1" });
    expect(row).not.toHaveProperty("plan");
  });

  it("assinatura ativa libera o plano do preço, ignorando metadata.plan", async () => {
    const { writes } = await send("customer.subscription.updated", subscription(["price_basic_m"]));
    expect(tenantUpdate(writes)).toMatchObject({ plan: "basic", subscription_status: "active" });
    expect(writes.find((w) => w.table === "subscriptions")).toMatchObject({
      op: "upsert",
      row: { plan: "basic" },
    });
  });

  it("preço desconhecido mantém o plano atual e só atualiza o estado", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { status, writes } = await send(
      "customer.subscription.updated",
      subscription(["price_desconhecido"]),
    );
    expect(status).toBe(200);
    expect(tenantUpdate(writes)).not.toHaveProperty("plan");
    expect(writes.find((w) => w.table === "subscriptions")?.op).toBe("update");
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it("assinatura inativa rebaixa para grátis mesmo com preço válido", async () => {
    const { writes } = await send(
      "customer.subscription.updated",
      subscription(["price_pro_m"], { status: "past_due" }),
    );
    expect(tenantUpdate(writes)).toMatchObject({ plan: "free", subscription_status: "past_due" });
  });
});
