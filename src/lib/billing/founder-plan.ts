/**
 * Plano de fundador cobrado manualmente (fase de pilotos — P1-5).
 *
 * Na fase de pilotos o pagamento acontece FORA do app (Pix, boleto,
 * transferência ou link de pagamento). O administrador da plataforma registra
 * o recebimento e libera o plano da empresa. Este módulo é puro: valida a
 * entrada, calcula o período pago e monta as linhas gravadas pelo servidor —
 * sem tocar no banco, para ser testável.
 *
 * Regras:
 *  - o valor é o que foi RECEBIDO, em centavos (inteiro); "cortesia" exige 0
 *    e qualquer outra forma exige valor > 0 (nunca um plano pago "sem valor");
 *  - o período é contado em meses-calendário a partir do início informado;
 *  - `plan_limits` não muda aqui (decisão da diretoria: só após entrevistas).
 */
import { z } from "zod";
import type { PlanId } from "@/lib/plans";

export const FOUNDER_PAYMENT_METHODS = [
  "pix",
  "boleto",
  "transferencia",
  "link_stripe",
  "link_mp",
  "cortesia",
] as const;
export type FounderPaymentMethod = (typeof FOUNDER_PAYMENT_METHODS)[number];

export const FOUNDER_PAYMENT_METHOD_LABEL: Record<FounderPaymentMethod, string> = {
  pix: "Pix",
  boleto: "Boleto",
  transferencia: "Transferência",
  link_stripe: "Link de pagamento (Stripe)",
  link_mp: "Link de pagamento (Mercado Pago)",
  cortesia: "Cortesia (sem cobrança)",
};

/** Ação gravada em `subscription_audit_log.action`. */
export const FOUNDER_AUDIT_ACTION = "founder_manual_payment";
/** Prefixo do id da assinatura manual em `subscriptions.stripe_subscription_id`. */
export const FOUNDER_SUBSCRIPTION_PREFIX = "manual_";

const MAX_AMOUNT_CENTS = 100_000_00; // R$ 100.000 — acima disso, erro de digitação

/** Remove caracteres de controle e espaços nas pontas (texto livre do admin). */
function cleanText(value: string): string {
  // eslint-disable-next-line no-control-regex
  return value.replace(/[\u0000-\u001f\u007f]/g, " ").trim();
}

export const FounderPlanInputSchema = z
  .object({
    tenantId: z.string().uuid(),
    plan: z.enum(["basic", "pro", "premium"]),
    months: z.number().int().min(1).max(12),
    amountCents: z.number().int().min(0).max(MAX_AMOUNT_CENTS),
    method: z.enum(FOUNDER_PAYMENT_METHODS),
    paymentReference: z.string().max(120).transform(cleanText).default(""),
    note: z.string().max(500).transform(cleanText).default(""),
    /** Início do período (ISO). Ausente = agora. */
    periodStart: z.iso.datetime({ offset: true }).optional(),
  })
  .superRefine((v, ctx) => {
    if (v.method === "cortesia" && v.amountCents !== 0) {
      ctx.addIssue({
        code: "custom",
        path: ["amountCents"],
        message: "Cortesia não tem valor recebido.",
      });
    }
    if (v.method !== "cortesia" && v.amountCents === 0) {
      ctx.addIssue({
        code: "custom",
        path: ["amountCents"],
        message: "Informe o valor recebido (ou use Cortesia).",
      });
    }
    if (v.method !== "cortesia" && v.paymentReference.length === 0) {
      ctx.addIssue({
        code: "custom",
        path: ["paymentReference"],
        message: "Informe a referência do pagamento (id do Pix, nº do boleto, link).",
      });
    }
  });

export type FounderPlanInput = z.infer<typeof FounderPlanInputSchema>;

/** Tipo de plano do enum legado `subscription_plan` usado no log de auditoria. */
export type AuditPlanType = "FREE" | "PRO" | "INDUSTRIAL";

export function auditPlanType(plan: string | null | undefined): AuditPlanType {
  const p = (plan ?? "free").toLowerCase();
  if (p === "premium") return "INDUSTRIAL";
  if (p === "basic" || p === "pro") return "PRO";
  return "FREE";
}

/**
 * Soma meses-calendário em UTC. Dia que não existe no mês de destino
 * (31/01 + 1 mês) vai para o último dia desse mês — nunca transborda para o
 * mês seguinte (o cliente não ganha nem perde dias por aritmética).
 */
export function addMonthsUTC(start: Date, months: number): Date {
  const y = start.getUTCFullYear();
  const m = start.getUTCMonth() + months;
  const lastDay = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  const day = Math.min(start.getUTCDate(), lastDay);
  return new Date(
    Date.UTC(
      y,
      m,
      day,
      start.getUTCHours(),
      start.getUTCMinutes(),
      start.getUTCSeconds(),
      start.getUTCMilliseconds(),
    ),
  );
}

export interface FounderGrantPlan {
  subscriptionId: string;
  periodStart: Date;
  periodEnd: Date;
  tenantUpdate: { plan: PlanId; subscription_status: "active"; updated_at: string };
  subscriptionRow: {
    tenant_id: string;
    plan: PlanId;
    status: "active";
    stripe_subscription_id: string;
    current_period_start: string;
    current_period_end: string;
    updated_at: string;
  };
  auditRow: {
    user_id: string;
    action: typeof FOUNDER_AUDIT_ACTION;
    old_plan_type: AuditPlanType;
    new_plan_type: AuditPlanType;
    new_status: "active";
    reason: string;
    metadata: {
      target_tenant_id: string;
      target_tenant_name: string | null;
      old_plan: string;
      new_plan: PlanId;
      months: number;
      amount_cents: number;
      currency: "BRL";
      method: FounderPaymentMethod;
      payment_reference: string;
      note: string;
      period_start: string;
      period_end: string;
      subscription_id: string;
    };
  };
}

/**
 * Monta o que o servidor grava. `grantId` deve ser único por registro (o
 * servidor usa um UUID aleatório): cada pagamento é uma assinatura própria,
 * para o histórico não ser sobrescrito.
 */
export function planFounderGrant(args: {
  input: FounderPlanInput;
  adminUserId: string;
  tenant: { name: string | null; plan: string | null };
  grantId: string;
  now: Date;
}): FounderGrantPlan {
  const { input, adminUserId, tenant, grantId, now } = args;
  const periodStart = input.periodStart ? new Date(input.periodStart) : now;
  if (Number.isNaN(periodStart.getTime())) throw new Error("invalid_period_start");
  const periodEnd = addMonthsUTC(periodStart, input.months);
  const nowIso = now.toISOString();
  const subscriptionId = `${FOUNDER_SUBSCRIPTION_PREFIX}${grantId}`;
  const oldPlan = (tenant.plan ?? "free").toLowerCase();

  return {
    subscriptionId,
    periodStart,
    periodEnd,
    tenantUpdate: { plan: input.plan, subscription_status: "active", updated_at: nowIso },
    subscriptionRow: {
      tenant_id: input.tenantId,
      plan: input.plan,
      status: "active",
      stripe_subscription_id: subscriptionId,
      current_period_start: periodStart.toISOString(),
      current_period_end: periodEnd.toISOString(),
      updated_at: nowIso,
    },
    auditRow: {
      user_id: adminUserId,
      action: FOUNDER_AUDIT_ACTION,
      old_plan_type: auditPlanType(oldPlan),
      new_plan_type: auditPlanType(input.plan),
      new_status: "active",
      reason: input.method === "cortesia" ? "founder_courtesy" : "founder_manual_payment",
      metadata: {
        target_tenant_id: input.tenantId,
        target_tenant_name: tenant.name,
        old_plan: oldPlan,
        new_plan: input.plan,
        months: input.months,
        amount_cents: input.amountCents,
        currency: "BRL",
        method: input.method,
        payment_reference: input.paymentReference,
        note: input.note,
        period_start: periodStart.toISOString(),
        period_end: periodEnd.toISOString(),
        subscription_id: subscriptionId,
      },
    },
  };
}

/** Converte "1.234,56" / "1234.56" / "349" em centavos; inválido → null. */
export function parseBRLToCents(text: string): number | null {
  const raw = text.replace(/[R$\s]/g, "");
  if (raw === "") return null;
  let normalized = raw;
  if (raw.includes(",")) normalized = raw.replace(/\./g, "").replace(",", ".");
  if (!/^\d+(\.\d{1,2})?$/.test(normalized)) return null;
  const cents = Math.round(Number(normalized) * 100);
  return Number.isSafeInteger(cents) ? cents : null;
}

/** Escapa um termo para o filtro `ilike` (o `%`/`_` do usuário vira literal). */
export function escapeIlike(term: string): string {
  return term.replace(/[\\%_]/g, (c) => `\\${c}`);
}

/** Leitura de volta do `metadata` gravado (dado do banco = não confiável). */
export const FounderGrantMetadataSchema = z.object({
  target_tenant_id: z.string(),
  target_tenant_name: z.string().nullable(),
  new_plan: z.string(),
  months: z.number(),
  amount_cents: z.number(),
  method: z.enum(FOUNDER_PAYMENT_METHODS),
  payment_reference: z.string(),
  period_end: z.string(),
});
export type FounderGrantSummary = z.infer<typeof FounderGrantMetadataSchema>;
