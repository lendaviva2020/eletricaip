// Débito de créditos de IA — ANTES de chamar o modelo.
//
// Uma só régua para todo uso de IA: cada operação tem custo fixo em créditos
// (`ai_credit_costs`) e a RPC `consume_ai_credits` debita de forma atômica no
// contador mensal da empresa (`usage_records`), recusando com
// `insufficient_credits` quando o plano não comporta. Tokens brutos do provedor
// NÃO entram nesse contador (antes o chat somava centenas de tokens por
// resposta a um limite medido em créditos — 150/400/1500 por mês).
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { classifyDbError, dbError } from "@/lib/security/db-error";

/** Operações cobradas e o nome delas em `ai_credit_costs`. */
export type AiCreditOperation =
  "assistant_message" | "generate_panel" | "generate_single_line" | "ai_fix_diagnostics";

export type AiChargeResult =
  | { readonly ok: true; readonly remaining: number | null; readonly unlimited: boolean }
  | {
      readonly ok: false;
      readonly code: "INSUFFICIENT_CREDITS" | "CREDIT_ERROR";
      readonly message: string;
    };

export const INSUFFICIENT_CREDITS_MESSAGE =
  "Créditos de IA insuficientes neste mês. Veja os planos em Configurações → Faturamento.";

interface ConsumeReply {
  remaining?: unknown;
  unlimited?: unknown;
}

/**
 * Debita os créditos da operação no contexto do usuário (RLS/`auth.uid()`).
 * Falha de banco é fail-closed: sem débito confirmado, não há chamada à IA.
 */
export async function chargeAiCredits(
  supabase: Pick<SupabaseClient<Database>, "rpc">,
  operation: AiCreditOperation,
): Promise<AiChargeResult> {
  const { data, error } = await supabase.rpc("consume_ai_credits", { p_operation: operation });
  if (error) {
    const msg = String(error.message ?? "");
    if (msg.includes("insufficient_credits")) {
      return { ok: false, code: "INSUFFICIENT_CREDITS", message: INSUFFICIENT_CREDITS_MESSAGE };
    }
    // `unknown_operation`/`no_tenant` e indisponibilidade: registra e recusa.
    const safe = dbError(`ai_credits.${operation}`, error);
    return {
      ok: false,
      code: "CREDIT_ERROR",
      message:
        classifyDbError(error) === "UNAVAILABLE"
          ? safe.message
          : "Não foi possível debitar os créditos de IA agora. Tente novamente.",
    };
  }
  const reply = (data && typeof data === "object" ? data : {}) as ConsumeReply;
  return {
    ok: true,
    unlimited: reply.unlimited === true,
    remaining: typeof reply.remaining === "number" ? reply.remaining : null,
  };
}
