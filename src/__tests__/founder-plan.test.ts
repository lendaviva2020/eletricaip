// P1-5 — plano de fundador cobrado manualmente. Supabase mocado, nenhum dado real.
import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  FOUNDER_AUDIT_ACTION,
  FounderPlanInputSchema,
  addMonthsUTC,
  auditPlanType,
  escapeIlike,
  parseBRLToCents,
  planFounderGrant,
} from "@/lib/billing/founder-plan";

vi.mock("@tanstack/react-start", () => {
  const chain = {
    middleware: () => chain,
    inputValidator: () => chain,
    handler: <T>(fn: T): T => fn,
  };
  return { createServerFn: () => chain, createMiddleware: () => chain };
});
vi.mock("@tanstack/react-start/server", () => ({ getRequestHeader: () => undefined }));
vi.mock("@/integrations/supabase/auth-middleware", () => ({
  requireSupabaseAuth: {},
  requireActiveSession: {},
}));

interface Call {
  table: string;
  op: string;
  payload?: unknown;
  filters: Array<[string, unknown]>;
}
const state: {
  calls: Call[];
  tenant: { id: string; name: string; plan: string } | null;
  failOn: string | null;
} = { calls: [], tenant: null, failOn: null };

function table(name: string) {
  const call: Call = { table: name, op: "", filters: [] };
  state.calls.push(call);
  const result = () => {
    const key = `${call.op}:${name}`;
    const error = state.failOn === key ? { message: "boom", code: "XX000" } : null;
    return { data: call.op === "select" ? state.tenant : null, error };
  };
  const node = {
    select: () => ((call.op = "select"), node),
    insert: (p: unknown) => ((call.op = "insert"), (call.payload = p), node),
    update: (p: unknown) => ((call.op = "update"), (call.payload = p), node),
    eq: (c: string, v: unknown) => (call.filters.push([c, v]), node),
    maybeSingle: async () => result(),
    then: (ok: (v: unknown) => unknown, ko?: (e: unknown) => unknown) =>
      Promise.resolve(result()).then(ok, ko),
  };
  return node;
}
vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: { from: (t: string) => table(t) },
}));

const TENANT = "11111111-1111-4111-8111-111111111111";
const ADMIN = "22222222-2222-4222-8222-222222222222";

function input(over: Record<string, unknown> = {}) {
  return FounderPlanInputSchema.parse({
    tenantId: TENANT,
    plan: "pro",
    months: 3,
    amountCents: 73290,
    method: "pix",
    paymentReference: "E123456789",
    note: "piloto 1",
    ...over,
  });
}

function ctx(isAdmin: boolean) {
  return {
    userId: ADMIN,
    claims: {},
    supabase: { rpc: async () => ({ data: isAdmin, error: null }) },
  };
}

describe("validação da entrada", () => {
  it("aceita pagamento normal e limpa caracteres de controle", () => {
    const v = input({ note: "  linha\u0000dois  " });
    expect(v.note).toBe("linha dois");
  });

  it("recusa cortesia com valor, pagamento sem valor e sem referência", () => {
    expect(() => input({ method: "cortesia", amountCents: 100 })).toThrow();
    expect(() => input({ amountCents: 0 })).toThrow();
    expect(() => input({ paymentReference: "   " })).toThrow();
    expect(input({ method: "cortesia", amountCents: 0, paymentReference: "" }).method).toBe(
      "cortesia",
    );
  });

  it("recusa meses fora de 1–12, valor fracionário e tenant inválido", () => {
    expect(() => input({ months: 0 })).toThrow();
    expect(() => input({ months: 13 })).toThrow();
    expect(() => input({ amountCents: 10.5 })).toThrow();
    expect(() => input({ tenantId: "x" })).toThrow();
  });
});

describe("cálculo do período e utilitários", () => {
  it("soma meses-calendário sem transbordar o fim do mês", () => {
    expect(addMonthsUTC(new Date("2026-01-31T10:00:00Z"), 1).toISOString()).toBe(
      "2026-02-28T10:00:00.000Z",
    );
    expect(addMonthsUTC(new Date("2026-12-18T00:00:00Z"), 12).toISOString()).toBe(
      "2027-12-18T00:00:00.000Z",
    );
  });

  it("converte valores em reais para centavos", () => {
    expect(parseBRLToCents("244,30")).toBe(24430);
    expect(parseBRLToCents("R$ 1.234,56")).toBe(123456);
    expect(parseBRLToCents("349")).toBe(34900);
    expect(parseBRLToCents("12,345")).toBeNull();
    expect(parseBRLToCents("abc")).toBeNull();
    expect(parseBRLToCents("")).toBeNull();
  });

  it("mapeia o plano para o enum do log e escapa curingas do ilike", () => {
    expect(auditPlanType("premium")).toBe("INDUSTRIAL");
    expect(auditPlanType("basic")).toBe("PRO");
    expect(auditPlanType(null)).toBe("FREE");
    expect(escapeIlike("50%_a\\b")).toBe("50\\%\\_a\\\\b");
  });

  it("monta assinatura, empresa e auditoria coerentes", () => {
    const g = planFounderGrant({
      input: input({ periodStart: "2026-12-18T12:00:00Z" }),
      adminUserId: ADMIN,
      tenant: { name: "Piloto Ltda", plan: "free" },
      grantId: "abc",
      now: new Date("2026-12-18T15:00:00Z"),
    });
    expect(g.subscriptionRow.stripe_subscription_id).toBe("manual_abc");
    expect(g.subscriptionRow.current_period_end).toBe("2027-03-18T12:00:00.000Z");
    expect(g.tenantUpdate).toMatchObject({ plan: "pro", subscription_status: "active" });
    expect(g.auditRow).toMatchObject({
      action: FOUNDER_AUDIT_ACTION,
      old_plan_type: "FREE",
      new_plan_type: "PRO",
      reason: "founder_manual_payment",
    });
    expect(g.auditRow.metadata).toMatchObject({
      target_tenant_id: TENANT,
      amount_cents: 73290,
      method: "pix",
      payment_reference: "E123456789",
      subscription_id: "manual_abc",
    });
  });
});

describe("grantFounderPlan (servidor)", () => {
  beforeEach(() => {
    state.calls = [];
    state.tenant = { id: TENANT, name: "Piloto Ltda", plan: "free" };
    state.failOn = null;
  });

  async function load() {
    const mod = await import("@/lib/billing.functions");
    return mod.grantFounderPlan as unknown as (a: {
      data: ReturnType<typeof input>;
      context: ReturnType<typeof ctx>;
    }) => Promise<{ plan: string; periodEnd: string; subscriptionId: string }>;
  }

  it("recusa quem não é administrador da plataforma sem tocar no banco", async () => {
    const grant = await load();
    await expect(grant({ data: input(), context: ctx(false) })).rejects.toThrow("forbidden");
    expect(state.calls).toHaveLength(0);
  });

  it("grava auditoria → assinatura → plano, nessa ordem, na empresa escolhida", async () => {
    const grant = await load();
    const res = await grant({ data: input(), context: ctx(true) });
    expect(res.plan).toBe("pro");
    expect(res.subscriptionId).toMatch(/^manual_/);
    const writes = state.calls.filter((c) => c.op !== "select").map((c) => `${c.op}:${c.table}`);
    expect(writes).toEqual([
      "insert:subscription_audit_log",
      "insert:subscriptions",
      "update:tenants",
    ]);
    const upd = state.calls.find((c) => c.op === "update");
    expect(upd?.filters).toContainEqual(["id", TENANT]);
  });

  it("empresa inexistente: nada é gravado", async () => {
    state.tenant = null;
    const grant = await load();
    await expect(grant({ data: input(), context: ctx(true) })).rejects.toThrow("tenant_not_found");
    expect(state.calls.filter((c) => c.op !== "select")).toHaveLength(0);
  });

  it("falha na auditoria: o plano NÃO é liberado", async () => {
    state.failOn = "insert:subscription_audit_log";
    const grant = await load();
    await expect(grant({ data: input(), context: ctx(true) })).rejects.toThrow();
    expect(state.calls.some((c) => c.op === "update")).toBe(false);
    expect(state.calls.some((c) => c.table === "subscriptions")).toBe(false);
  });
});
