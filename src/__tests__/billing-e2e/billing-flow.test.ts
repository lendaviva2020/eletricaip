/**
 * P0-4 — pagamento ponta a ponta SEM chaves reais.
 *
 * Os webhooks chegam assinados com segredos de TESTE, passam pelos handlers de
 * produção (`processStripeWebhookRequest`, `processMpWebhookRequest`,
 * `processExpireSubscriptionsRequest`) e gravam num Postgres descartável com a
 * cadeia inteira de migrations, através do PostgREST (o mesmo caminho do
 * Supabase: RPCs, índices únicos, gatilhos e o ledger de webhooks no banco).
 *
 * Só a API de pagamentos do Mercado Pago é simulada (`fetchImpl`): é ela que
 * exige a chave real. Rode por `scripts/billing/run-billing-e2e.sh`.
 */
import { createHmac, randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { SignJWT } from "jose";
import type { Database } from "@/integrations/supabase/types";
import {
  SupabaseFleetStorageBackend,
  type SupabaseAdminClientLike,
} from "@/lib/edge/fleet-supabase-store.server";
import { planCharge, type BillingInterval, type PlanId } from "@/lib/plans";
import { processStripeWebhookRequest } from "@/routes/api/public/stripe.webhook";
import { processMpWebhookRequest, type MpPayment } from "@/routes/api/public/mp.webhook";
import { processExpireSubscriptionsRequest } from "@/routes/api/public/cron.expire-subscriptions";

const POSTGREST_URL = process.env.BILLING_E2E_POSTGREST_URL ?? "";
const JWT_SECRET = process.env.BILLING_E2E_JWT_SECRET ?? "";
if (!POSTGREST_URL || !JWT_SECRET) {
  throw new Error(
    "Rode por scripts/billing/run-billing-e2e.sh (sobe Postgres + PostgREST descartáveis).",
  );
}

/** Critério A7: plano ativado em até 2 minutos após o pagamento. */
const A7_LIMIT_MS = 120_000;

// Segredos de TESTE, gerados por execução. Nunca são chaves de provedor.
const STRIPE_SECRET = `whsec_test_${randomUUID()}`;
const MP_SECRET = `mp_test_${randomUUID()}`;
const MP_TOKEN = `mp_token_test_${randomUUID()}`;
const CRON_SECRET = `cron_test_${randomUUID()}`;

const PRICE_ENV = {
  VITE_STRIPE_PRICE_BASIC_MONTHLY: "price_test_basic_m",
  VITE_STRIPE_PRICE_BASIC_YEARLY: "price_test_basic_y",
  VITE_STRIPE_PRICE_PRO_MONTHLY: "price_test_pro_m",
  VITE_STRIPE_PRICE_PRO_YEARLY: "price_test_pro_y",
  VITE_STRIPE_PRICE_PREMIUM_MONTHLY: "price_test_premium_m",
  VITE_STRIPE_PRICE_PREMIUM_YEARLY: "price_test_premium_y",
} as const;

let proxy: Server;
let db: SupabaseClient<Database>;
let ledger: SupabaseFleetStorageBackend;

/**
 * O supabase-js fala com `<url>/rest/v1/*`; o PostgREST serve na raiz. Este
 * proxy só remove o prefixo (o resto da requisição segue igual).
 */
function startRestProxy(target: string): Promise<Server> {
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      const path = (req.url ?? "/").replace(/^\/rest\/v1/, "") || "/";
      const headers = new Headers();
      for (const [k, v] of Object.entries(req.headers)) {
        if (k === "host" || k === "content-length" || v === undefined) continue;
        headers.set(k, Array.isArray(v) ? v.join(", ") : v);
      }
      const body = chunks.length > 0 ? Buffer.concat(chunks) : undefined;
      fetch(`${target}${path}`, { method: req.method, headers, body })
        .then(async (upstream) => {
          const out = Buffer.from(await upstream.arrayBuffer());
          const outHeaders: Record<string, string> = {};
          upstream.headers.forEach((value, key) => {
            if (key !== "content-encoding" && key !== "transfer-encoding") outHeaders[key] = value;
          });
          res.writeHead(upstream.status, outHeaders);
          res.end(out);
        })
        .catch((err: unknown) => {
          res.writeHead(502);
          res.end(String(err));
        });
    });
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server)));
}

beforeAll(async () => {
  proxy = await startRestProxy(POSTGREST_URL);
  const { port } = proxy.address() as AddressInfo;
  // Mesmo papel que a chave de serviço do Supabase (BYPASSRLS).
  const serviceJwt = await new SignJWT({ role: "service_role" })
    .setProtectedHeader({ alg: "HS256", typ: "JWT" })
    .setIssuedAt()
    .setExpirationTime("1h")
    .sign(new TextEncoder().encode(JWT_SECRET));
  db = createClient<Database>(`http://127.0.0.1:${port}`, serviceJwt, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  // Ledger de webhooks no banco, como em produção (begin/complete_webhook_event_atomic).
  ledger = new SupabaseFleetStorageBackend(db as unknown as SupabaseAdminClientLike);
});

afterAll(async () => {
  await new Promise<void>((resolve) => proxy.close(() => resolve()));
});

// ── Ajudantes ────────────────────────────────────────────────────────────

interface TenantRow {
  plan: string | null;
  subscription_status: string | null;
  stripe_customer_id: string | null;
  stripe_subscription_id: string | null;
  updated_at: string | null;
}

async function newTenant(plan: PlanId = "free"): Promise<string> {
  const id = randomUUID();
  const { error } = await db
    .from("tenants")
    .insert({ id, name: `Empresa ${id.slice(0, 8)}`, slug: `e2e-${id}`, plan });
  if (error) throw new Error(`seed tenant: ${error.message}`);
  return id;
}

async function tenant(id: string): Promise<TenantRow> {
  const { data, error } = await db
    .from("tenants")
    .select("plan, subscription_status, stripe_customer_id, stripe_subscription_id, updated_at")
    .eq("id", id)
    .single();
  if (error || !data) throw new Error(`ler tenant: ${error?.message ?? "sem linha"}`);
  return data;
}

async function subscriptionsOf(tenantId: string) {
  const { data, error } = await db
    .from("subscriptions")
    .select("id, plan, status, stripe_subscription_id, current_period_end")
    .eq("tenant_id", tenantId);
  if (error) throw new Error(`ler assinaturas: ${error.message}`);
  return data ?? [];
}

function stripeSignature(body: string, secret = STRIPE_SECRET, at = Date.now()): string {
  const t = Math.floor(at / 1000);
  const v1 = createHmac("sha256", secret).update(`${t}.${body}`).digest("hex");
  return `t=${t},v1=${v1}`;
}

async function sendStripe(event: unknown, signature?: string): Promise<Response> {
  const body = JSON.stringify(event);
  const request = new Request("http://localhost/api/public/stripe/webhook", {
    method: "POST",
    headers: { "stripe-signature": signature ?? stripeSignature(body) },
    body,
  });
  return processStripeWebhookRequest(request, {
    adminClient: db,
    asyncStore: ledger,
    webhookSecret: STRIPE_SECRET,
    priceEnv: PRICE_ENV,
  });
}

function stripeSubscription(
  type: "created" | "updated" | "deleted",
  tenantId: string,
  subId: string,
  priceId: string,
  status = "active",
  metadata: Record<string, string> = {},
) {
  const now = Math.floor(Date.now() / 1000);
  return {
    id: `evt_${randomUUID()}`,
    type: `customer.subscription.${type}`,
    data: {
      object: {
        id: subId,
        status,
        metadata: { tenant_id: tenantId, ...metadata },
        items: { data: [{ price: { id: priceId } }] },
        current_period_start: now,
        current_period_end: now + 30 * 86_400,
      },
    },
  };
}

/** API de pagamentos do Mercado Pago simulada (é a única parte que exige chave real). */
function mpApi(payments: Map<string, MpPayment>): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    const auth = new Headers(init?.headers).get("authorization");
    if (auth !== `Bearer ${MP_TOKEN}`) return new Response("unauthorized", { status: 401 });
    const match = url.match(/^https:\/\/api\.mercadopago\.com\/v1\/payments\/(\d+)$/);
    const payment = match ? payments.get(match[1]!) : undefined;
    if (!payment) return new Response("not_found", { status: 404 });
    return Response.json(payment);
  }) as typeof fetch;
}

function mpSignature(paymentId: string, requestId: string, secret = MP_SECRET): string {
  const ts = Math.floor(Date.now() / 1000);
  const v1 = createHmac("sha256", secret)
    .update(`id:${paymentId};request-id:${requestId};ts:${ts};`)
    .digest("hex");
  return `ts=${ts},v1=${v1}`;
}

async function sendMp(
  paymentId: string,
  payments: Map<string, MpPayment>,
  secret = MP_SECRET,
): Promise<Response> {
  const requestId = randomUUID();
  const request = new Request("http://localhost/api/public/mp/webhook", {
    method: "POST",
    headers: {
      "x-signature": mpSignature(paymentId, requestId, secret),
      "x-request-id": requestId,
      "content-type": "application/json",
    },
    body: JSON.stringify({ type: "payment", action: "payment.updated", data: { id: paymentId } }),
  });
  return processMpWebhookRequest(request, {
    adminClient: db,
    asyncStore: ledger,
    sharedSecret: MP_SECRET,
    accessToken: MP_TOKEN,
    fetchImpl: mpApi(payments),
  });
}

function mpPayment(
  id: string,
  tenantId: string,
  plan: PlanId,
  interval: BillingInterval,
  amount: number,
  status = "approved",
): MpPayment {
  return {
    id: Number(id),
    status,
    transaction_amount: amount,
    currency_id: "BRL",
    external_reference: `${tenantId}:${plan}:${interval}`,
    metadata: { tenant_id: tenantId, plan, interval },
  };
}

function uniqueMpId(): string {
  return String(Date.now()) + String(Math.floor(Math.random() * 1000)).padStart(3, "0");
}

// ── Stripe ───────────────────────────────────────────────────────────────

describe("Stripe: checkout → webhook → plano", () => {
  it("assinatura inválida é recusada e nada muda", async () => {
    const tenantId = await newTenant();
    const event = stripeSubscription(
      "created",
      tenantId,
      `sub_${randomUUID()}`,
      "price_test_pro_m",
    );
    const res = await sendStripe(event, stripeSignature(JSON.stringify(event), "whsec_errado"));
    expect(res.status).toBe(400);
    expect((await tenant(tenantId)).plan).toBe("free");
    expect(await subscriptionsOf(tenantId)).toHaveLength(0);
  });

  it("assinatura com mais de 5 minutos (replay) é recusada", async () => {
    const tenantId = await newTenant();
    const event = stripeSubscription(
      "created",
      tenantId,
      `sub_${randomUUID()}`,
      "price_test_pro_m",
    );
    const old = stripeSignature(JSON.stringify(event), STRIPE_SECRET, Date.now() - 10 * 60_000);
    expect((await sendStripe(event, old)).status).toBe(400);
    expect((await tenant(tenantId)).plan).toBe("free");
  });

  it("checkout concluído guarda o cliente, mas NÃO libera plano (metadata não prova pagamento)", async () => {
    const tenantId = await newTenant();
    const res = await sendStripe({
      id: `evt_${randomUUID()}`,
      type: "checkout.session.completed",
      data: {
        object: {
          client_reference_id: tenantId,
          customer: "cus_test_1",
          subscription: "sub_test_checkout",
          metadata: { tenant_id: tenantId, plan: "premium" },
        },
      },
    });
    expect(res.status).toBe(200);
    const t = await tenant(tenantId);
    expect(t.plan).toBe("free");
    expect(t.stripe_customer_id).toBe("cus_test_1");
  });

  it("assinatura ativa libera o plano do PREÇO em menos de 2 min (A7), ignorando metadata.plan", async () => {
    const tenantId = await newTenant();
    const subId = `sub_${randomUUID()}`;
    const started = Date.now();
    const res = await sendStripe(
      stripeSubscription("created", tenantId, subId, "price_test_pro_m", "active", {
        plan: "premium",
      }),
    );
    const elapsed = Date.now() - started;
    expect(res.status).toBe(200);
    expect(elapsed).toBeLessThan(A7_LIMIT_MS);
    const t = await tenant(tenantId);
    expect(t.plan).toBe("pro");
    expect(t.subscription_status).toBe("active");
    const subs = await subscriptionsOf(tenantId);
    expect(subs).toHaveLength(1);
    expect(subs[0]).toMatchObject({ plan: "pro", status: "active", stripe_subscription_id: subId });
  });

  it("o mesmo evento repetido não muda o estado de novo", async () => {
    const tenantId = await newTenant();
    const event = stripeSubscription(
      "created",
      tenantId,
      `sub_${randomUUID()}`,
      "price_test_pro_m",
    );
    expect((await sendStripe(event)).status).toBe(200);
    // Muda o estado por fora: um reprocessamento indevido o desfaria.
    await db.from("tenants").update({ plan: "basic" }).eq("id", tenantId);
    const before = await tenant(tenantId);
    expect((await sendStripe(event)).status).toBe(200);
    const after = await tenant(tenantId);
    expect(after.plan).toBe("basic");
    expect(after.updated_at).toBe(before.updated_at);
    expect(await subscriptionsOf(tenantId)).toHaveLength(1);
  });

  it("preço desconhecido mantém o plano atual; troca de plano pelo preço funciona", async () => {
    const tenantId = await newTenant();
    const subId = `sub_${randomUUID()}`;
    await sendStripe(stripeSubscription("created", tenantId, subId, "price_test_pro_m"));
    expect((await tenant(tenantId)).plan).toBe("pro");

    await sendStripe(stripeSubscription("updated", tenantId, subId, "price_desconhecido"));
    expect((await tenant(tenantId)).plan).toBe("pro");

    await sendStripe(stripeSubscription("updated", tenantId, subId, "price_test_premium_y"));
    expect((await tenant(tenantId)).plan).toBe("premium");
    const subs = await subscriptionsOf(tenantId);
    expect(subs).toHaveLength(1);
    expect(subs[0]?.plan).toBe("premium");
  });

  it("assinatura inadimplente ou cancelada volta ao plano grátis", async () => {
    const tenantId = await newTenant();
    const subId = `sub_${randomUUID()}`;
    await sendStripe(stripeSubscription("created", tenantId, subId, "price_test_basic_m"));
    expect((await tenant(tenantId)).plan).toBe("basic");

    await sendStripe(
      stripeSubscription("updated", tenantId, subId, "price_test_basic_m", "past_due"),
    );
    expect((await tenant(tenantId)).plan).toBe("free");

    await sendStripe(stripeSubscription("updated", tenantId, subId, "price_test_basic_m"));
    expect((await tenant(tenantId)).plan).toBe("basic");

    await sendStripe(
      stripeSubscription("deleted", tenantId, subId, "price_test_basic_m", "canceled"),
    );
    const t = await tenant(tenantId);
    expect(t.plan).toBe("free");
    expect(t.subscription_status).toBe("canceled");
    expect((await subscriptionsOf(tenantId))[0]?.status).toBe("canceled");
  });

  it("fatura paga é registrada uma vez", async () => {
    const tenantId = await newTenant();
    const invoiceId = `in_${randomUUID()}`;
    const event = {
      id: `evt_${randomUUID()}`,
      type: "invoice.paid",
      data: {
        object: {
          id: invoiceId,
          amount_paid: 34900,
          currency: "brl",
          metadata: { tenant_id: tenantId },
        },
      },
    };
    expect((await sendStripe(event)).status).toBe(200);
    expect((await sendStripe({ ...event, id: `evt_${randomUUID()}` })).status).toBe(200);
    const { data } = await db
      .from("invoices")
      .select("status, amount")
      .eq("stripe_invoice_id", invoiceId);
    expect(data).toEqual([{ status: "paid", amount: 34900 }]);
  });
});

// ── Mercado Pago ─────────────────────────────────────────────────────────

describe("Mercado Pago: pagamento → webhook → plano → vencimento", () => {
  it("assinatura inválida é recusada e nada muda", async () => {
    const tenantId = await newTenant();
    const id = uniqueMpId();
    const payments = new Map([
      [id, mpPayment(id, tenantId, "pro", "monthly", planCharge("pro", "monthly", false))],
    ]);
    expect((await sendMp(id, payments, "segredo_errado")).status).toBe(401);
    expect((await tenant(tenantId)).plan).toBe("free");
  });

  it("pagamento aprovado pelo preço cheio libera o plano em menos de 2 min (A7) e grava o vencimento", async () => {
    const tenantId = await newTenant();
    const id = uniqueMpId();
    const payments = new Map([
      [id, mpPayment(id, tenantId, "pro", "monthly", planCharge("pro", "monthly", false))],
    ]);
    const started = Date.now();
    const res = await sendMp(id, payments);
    const elapsed = Date.now() - started;
    expect(res.status).toBe(200);
    expect(elapsed).toBeLessThan(A7_LIMIT_MS);
    const t = await tenant(tenantId);
    expect(t.plan).toBe("pro");
    expect(t.subscription_status).toBe("active");
    const subs = await subscriptionsOf(tenantId);
    expect(subs).toHaveLength(1);
    expect(subs[0]?.stripe_subscription_id).toBe(`mp_${id}`);
    const days = (Date.parse(subs[0]!.current_period_end ?? "") - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(27);
    expect(days).toBeLessThan(32);
    const { data: inv } = await db
      .from("invoices")
      .select("status")
      .eq("stripe_invoice_id", `mp_${id}`);
    expect(inv).toEqual([{ status: "paid" }]);
  });

  it("preço de lançamento (30 %) é aceito", async () => {
    const tenantId = await newTenant();
    const id = uniqueMpId();
    const payments = new Map([
      [id, mpPayment(id, tenantId, "basic", "yearly", planCharge("basic", "yearly", true))],
    ]);
    expect((await sendMp(id, payments)).status).toBe(200);
    expect((await tenant(tenantId)).plan).toBe("basic");
  });

  it("pagamento ABAIXO do preço não libera o plano", async () => {
    const tenantId = await newTenant();
    const id = uniqueMpId();
    const below = Math.round((planCharge("premium", "monthly", true) - 1) * 100) / 100;
    const payments = new Map([[id, mpPayment(id, tenantId, "premium", "monthly", below)]]);
    expect((await sendMp(id, payments)).status).toBe(200);
    const t = await tenant(tenantId);
    expect(t.plan).toBe("free");
    expect(await subscriptionsOf(tenantId)).toHaveLength(0);
  });

  it("a mesma notificação repetida não muda o estado de novo", async () => {
    const tenantId = await newTenant();
    const id = uniqueMpId();
    const payments = new Map([
      [id, mpPayment(id, tenantId, "pro", "monthly", planCharge("pro", "monthly", false))],
    ]);
    expect((await sendMp(id, payments)).status).toBe(200);
    // Muda o estado por fora: um reprocessamento indevido o desfaria.
    await db.from("tenants").update({ plan: "basic" }).eq("id", tenantId);
    const before = await tenant(tenantId);
    expect((await sendMp(id, payments)).status).toBe(200);
    const after = await tenant(tenantId);
    expect(after.plan).toBe("basic");
    expect(after.updated_at).toBe(before.updated_at);
    expect(await subscriptionsOf(tenantId)).toHaveLength(1);
  });

  it("estorno depois de aprovado volta ao plano grátis; voltar a 'aprovado' é recusado", async () => {
    const tenantId = await newTenant();
    const id = uniqueMpId();
    const amount = planCharge("pro", "monthly", false);
    const payments = new Map([[id, mpPayment(id, tenantId, "pro", "monthly", amount)]]);
    await sendMp(id, payments);
    expect((await tenant(tenantId)).plan).toBe("pro");

    payments.set(id, mpPayment(id, tenantId, "pro", "monthly", amount, "refunded"));
    expect((await sendMp(id, payments)).status).toBe(200);
    const t = await tenant(tenantId);
    expect(t.plan).toBe("free");
    expect(t.subscription_status).toBe("refunded");

    // refunded → pending não é transição válida.
    payments.set(id, mpPayment(id, tenantId, "pro", "monthly", amount, "pending"));
    expect((await sendMp(id, payments)).status).toBe(409);
    expect((await tenant(tenantId)).plan).toBe("free");
  });

  const cronCall = (auth?: string, secret: string | undefined = CRON_SECRET) =>
    processExpireSubscriptionsRequest(
      new Request("http://localhost/api/public/cron/expire-subscriptions", {
        headers: auth ? { authorization: auth } : {},
      }),
      { adminClient: db, cronSecret: secret },
    );

  it("o cron exige o segredo (sem segredo 503, segredo errado 401)", async () => {
    expect((await cronCall(undefined, "")).status).toBe(503);
    expect((await cronCall("Bearer errado")).status).toBe(401);
  });

  // BILL-01 (defeito conhecido, pendente de migration após o P0-1):
  // subscriptions.current_period_start/end são TEXT no banco (confirmado em
  // produção) e expire_overdue_subscriptions() compara com timestamptz →
  // "operator does not exist: text < timestamp with time zone". O cron diário
  // responde 500 e NENHUM plano pago pelo Mercado Pago vence. `it.fails` passa
  // enquanto o defeito existir e fica VERMELHO quando a migration o corrigir:
  // aí troque por `it`.
  it.fails("BILL-01: o cron rebaixa só o que venceu há mais de 3 dias", async () => {
    const overdue = await newTenant();
    const recent = await newTenant();
    for (const t of [overdue, recent]) {
      const id = uniqueMpId();
      const payments = new Map([
        [id, mpPayment(id, t, "pro", "monthly", planCharge("pro", "monthly", false))],
      ]);
      expect((await sendMp(id, payments)).status).toBe(200);
    }
    const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();
    await db
      .from("subscriptions")
      .update({ current_period_end: daysAgo(5) })
      .eq("tenant_id", overdue);
    await db
      .from("subscriptions")
      .update({ current_period_end: daysAgo(1) })
      .eq("tenant_id", recent);

    const res = await cronCall(`Bearer ${CRON_SECRET}`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; expired: number };
    expect(body.ok).toBe(true);
    expect(body.expired).toBeGreaterThanOrEqual(1);

    const o = await tenant(overdue);
    expect(o.plan).toBe("free");
    expect(o.subscription_status).toBe("expired");
    expect((await tenant(recent)).plan).toBe("pro");
  });
});
