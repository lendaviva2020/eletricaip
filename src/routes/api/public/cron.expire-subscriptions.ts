/**
 * Cron diário (Vercel Cron, ver vercel.json): rebaixa para "free" as
 * assinaturas por pagamento avulso (Mercado Pago) vencidas há mais de 3 dias.
 *
 * Autenticação: a Vercel envia `Authorization: Bearer <CRON_SECRET>`. Sem o
 * segredo configurado a rota responde 503 (nunca roda aberta).
 */
import { createFileRoute } from "@tanstack/react-router";
import { timingSafeEqual } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";

function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

export interface ExpireSubscriptionsDeps {
  /** Cliente com service role (padrão: `supabaseAdmin`). */
  adminClient?: SupabaseClient<Database>;
  /** Segredo do cron (padrão: variável `CRON_SECRET`). */
  cronSecret?: string;
}

export async function processExpireSubscriptionsRequest(
  request: Request,
  deps?: ExpireSubscriptionsDeps,
): Promise<Response> {
  const headers = { "Content-Type": "application/json" };
  const secret = (deps?.cronSecret ?? process.env.CRON_SECRET)?.trim();
  if (!secret) {
    return new Response(JSON.stringify({ ok: false, error: "cron_not_configured" }), {
      status: 503,
      headers,
    });
  }
  const auth = request.headers.get("authorization") ?? "";
  if (!safeEqual(auth, `Bearer ${secret}`)) {
    return new Response(JSON.stringify({ ok: false, error: "unauthorized" }), {
      status: 401,
      headers,
    });
  }
  const db =
    deps?.adminClient ?? (await import("@/integrations/supabase/client.server")).supabaseAdmin;
  const { data, error } = await db.rpc("expire_overdue_subscriptions");
  if (error) {
    console.error("[cron.expire-subscriptions]", error.message);
    return new Response(JSON.stringify({ ok: false, error: "rpc_failed" }), {
      status: 500,
      headers,
    });
  }
  return new Response(JSON.stringify({ ok: true, expired: Number(data ?? 0) }), {
    status: 200,
    headers,
  });
}

export const Route = createFileRoute("/api/public/cron/expire-subscriptions")({
  server: {
    handlers: {
      GET: async ({ request }) => processExpireSubscriptionsRequest(request),
    },
  },
});
