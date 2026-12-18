import { createServerFn } from "@tanstack/react-start";
import { getRequestHeader } from "@tanstack/react-start/server";
import { z } from "zod";
import { requireSupabaseAuth, requireActiveSession } from "@/integrations/supabase/auth-middleware";
import { LAUNCH_OFFER, planCharge, type BillingInterval } from "@/lib/plans";
import { STRIPE_PRICE_ENV } from "@/lib/billing/stripe-plan";
import { dbError } from "@/lib/security/db-error";
import {
  FOUNDER_AUDIT_ACTION,
  FounderGrantMetadataSchema,
  FounderPlanInputSchema,
  escapeIlike,
  planFounderGrant,
} from "@/lib/billing/founder-plan";
// NOTE: do NOT import `supabaseAdmin` at module scope — the getter throws if
// SUPABASE_SERVICE_ROLE_KEY is absent, which would break every handler in this
// file (including ones that don't need admin). Load it lazily inside handlers.
async function loadAdmin() {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin;
}
async function tryLoadAdmin() {
  try {
    return await loadAdmin();
  } catch (err) {
    console.warn("[billing] admin client unavailable:", (err as Error)?.message);
    return null;
  }
}

// Fonte única: o webhook usa o mesmo mapa para derivar o plano do price.id.
const PLAN_TO_STRIPE_ENV = STRIPE_PRICE_ENV;

type PaidPlan = "basic" | "pro" | "premium";

const CheckoutInputSchema = z.object({
  plan: z.enum(["basic", "pro", "premium"]),
  interval: z.enum(["monthly", "yearly"]).default("monthly"),
});

/**
 * Preço de lançamento: vale enquanto houver menos de LAUNCH_OFFER.slots
 * empresas pagantes. Contagem no servidor (service role); sem acesso ao
 * admin, NÃO concede desconto (fail-closed para receita).
 */
async function isLaunchEligible(): Promise<boolean> {
  const admin = await tryLoadAdmin();
  if (!admin) return false;
  const { count, error } = await admin
    .from("tenants")
    .select("id", { count: "exact", head: true })
    .neq("plan", "free");
  if (error) return false;
  return (count ?? 0) < LAUNCH_OFFER.slots;
}

const ORIGIN_FALLBACK = process.env.PUBLIC_APP_URL || "https://eletricaip.vercel.app";

function getAllowedOrigins(): Set<string> {
  const configured = (process.env.ALLOWED_ORIGINS || process.env.PUBLIC_APP_URL || "")
    .split(",")
    .map((o) => o.trim().replace(/\/$/, ""))
    .filter(Boolean);
  const origins = new Set<string>([
    ORIGIN_FALLBACK.replace(/\/$/, ""),
    "https://eletricaip.vercel.app",
    ...configured,
  ]);
  if (process.env.NODE_ENV !== "production") {
    origins.add("http://localhost:3000");
    origins.add("http://127.0.0.1:3000");
  }
  return origins;
}

function originFromHeader(): string {
  const fallback = (process.env.PUBLIC_APP_URL || ORIGIN_FALLBACK).replace(/\/$/, "");
  try {
    const rawOrigin = getRequestHeader("origin")?.trim();
    if (!rawOrigin) return fallback;
    const parsed = new URL(rawOrigin);
    const normalized = `${parsed.protocol}//${parsed.host}`.replace(/\/$/, "");
    if (getAllowedOrigins().has(normalized)) {
      return normalized;
    }
    console.warn("[billing] Ignored untrusted Origin header:", rawOrigin);
    return fallback;
  } catch {
    return fallback;
  }
}

async function requireTenantBillingAdmin(
  supabase: import("@supabase/supabase-js").SupabaseClient,
  userId: string,
): Promise<string> {
  const { data: profile } = await supabase
    .from("profiles")
    .select("tenant_id")
    .eq("id", userId)
    .maybeSingle();
  const tenantId = profile?.tenant_id;
  if (!tenantId) throw new Error("no_tenant");

  const { data: membership } = await supabase
    .from("tenant_memberships")
    .select("role")
    .eq("tenant_id", tenantId)
    .eq("user_id", userId)
    .maybeSingle();

  if (membership?.role !== "owner" && membership?.role !== "admin") {
    throw new Response("Forbidden: apenas owner ou admin pode alterar faturamento.", {
      status: 403,
    });
  }
  return tenantId;
}

async function isPlatformAdminUser(context: {
  userId: string;
  claims?: Record<string, unknown>;
  supabase: import("@supabase/supabase-js").SupabaseClient;
}): Promise<boolean> {
  // Use SECURITY DEFINER RPC so this works with the user-auth client and
  // does not require SUPABASE_SERVICE_ROLE_KEY at runtime.
  const { data, error } = await context.supabase.rpc("is_platform_admin");
  if (error) {
    console.error("[isPlatformAdminUser] rpc error", error.message);
    return false;
  }
  return Boolean(data);
}

/** Read current billing snapshot for the active tenant. */
export const getBillingOverview = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { supabase, userId } = context;
    const { data: profile } = await supabase
      .from("profiles")
      .select("tenant_id")
      .eq("id", userId)
      .maybeSingle();
    const tenantId = profile?.tenant_id;
    if (!tenantId) throw new Error("no_tenant");

    // stripe_customer_id / stripe_subscription_id are revoked from `authenticated`
    // by the security hardening migration — read via admin client AFTER we
    // already verified the user belongs to this tenant (profile.tenant_id).
    const admin = await tryLoadAdmin();
    const [
      { data: tenant },
      { data: tenantPrivate },
      { data: subs },
      { data: invoices },
      { data: usage },
    ] = await Promise.all([
      supabase.from("tenants").select("plan, subscription_status").eq("id", tenantId).maybeSingle(),
      admin
        ? admin
            .from("tenants")
            .select("stripe_customer_id, stripe_subscription_id")
            .eq("id", tenantId)
            .maybeSingle()
        : Promise.resolve({
            data: null as {
              stripe_customer_id: string | null;
              stripe_subscription_id: string | null;
            } | null,
          }),
      supabase
        .from("subscriptions")
        .select("*")
        .eq("tenant_id", tenantId)
        .order("created_at", { ascending: false })
        .limit(5),
      supabase
        .from("invoices")
        .select("*")
        .eq("tenant_id", tenantId)
        .order("created_at", { ascending: false })
        .limit(10),
      supabase
        .from("usage_records")
        .select("*")
        .eq("tenant_id", tenantId)
        .order("period", { ascending: false })
        .limit(1),
    ]);

    return {
      tenantId,
      plan: tenant?.plan ?? "free",
      stripeCustomerId: tenantPrivate?.stripe_customer_id ?? null,
      subscriptionStatus: tenant?.subscription_status ?? null,
      subscriptions: subs ?? [],
      invoices: invoices ?? [],
      usage: usage?.[0] ?? null,
    };
  });

/** Manual plan change — platform-admin only (server-enforced via RPC). */
export const changePlanManual = createServerFn({ method: "POST" })
  .middleware([requireActiveSession])
  .inputValidator((input) =>
    z.object({ plan: z.enum(["free", "basic", "pro", "premium"]) }).parse(input),
  )
  .handler(async ({ data, context }) => {
    const { userId, claims } = context;
    if (!(await isPlatformAdminUser({ userId, claims, supabase: context.supabase })))
      throw new Error("forbidden");
    const supabaseAdmin = await loadAdmin();

    const { data: profile, error: profileError } = await supabaseAdmin
      .from("profiles")
      .select("tenant_id")
      .eq("id", userId)
      .maybeSingle();
    if (profileError) throw dbError("changePlanManual", profileError);
    if (!profile?.tenant_id) throw new Error("no_tenant");

    const { data: tenant, error: tenantError } = await supabaseAdmin
      .from("tenants")
      .select("plan")
      .eq("id", profile.tenant_id)
      .maybeSingle();
    if (tenantError) throw dbError("changePlanManual", tenantError);

    const oldPlan = (tenant?.plan ?? "free").toLowerCase();
    const oldPlanType =
      oldPlan === "premium"
        ? "INDUSTRIAL"
        : oldPlan === "basic" || oldPlan === "pro"
          ? "PRO"
          : "FREE";
    const newPlanType =
      data.plan === "premium"
        ? "INDUSTRIAL"
        : data.plan === "basic" || data.plan === "pro"
          ? "PRO"
          : "FREE";

    const { error: updateError } = await supabaseAdmin
      .from("tenants")
      .update({ plan: data.plan, updated_at: new Date().toISOString() })
      .eq("id", profile.tenant_id);
    if (updateError) throw dbError("changePlanManual", updateError);

    const { error: auditError } = await supabaseAdmin.from("subscription_audit_log").insert({
      user_id: userId,
      action: "manual_change",
      old_plan_type: oldPlanType,
      new_plan_type: newPlanType,
      reason: "platform_admin_override",
    });
    if (auditError) throw dbError("changePlanManual", auditError);

    return { tenant_id: profile.tenant_id, plan: data.plan };
  });

/**
 * Busca empresas pelo nome para o administrador da plataforma registrar um
 * pagamento de fundador (P1-5). Service role, no máximo 20 resultados, sem
 * dados pessoais (só id, nome, plano e status).
 */
export const searchTenantsForAdmin = createServerFn({ method: "POST" })
  .middleware([requireActiveSession])
  .inputValidator((input) => z.object({ query: z.string().trim().min(2).max(80) }).parse(input))
  .handler(async ({ data, context }) => {
    const { userId, claims } = context;
    if (!(await isPlatformAdminUser({ userId, claims, supabase: context.supabase })))
      throw new Error("forbidden");
    const supabaseAdmin = await loadAdmin();
    const { data: rows, error } = await supabaseAdmin
      .from("tenants")
      .select("id, name, plan, subscription_status")
      .ilike("name", `%${escapeIlike(data.query)}%`)
      .order("name", { ascending: true })
      .limit(20);
    if (error) throw dbError("searchTenantsForAdmin", error);
    return (rows ?? []).map((r) => ({
      id: r.id,
      name: r.name,
      plan: r.plan ?? "free",
      subscriptionStatus: r.subscription_status ?? null,
    }));
  });

/**
 * Registra um pagamento manual de fundador e libera o plano de QUALQUER
 * empresa (fase de pilotos — P1-5). Só administrador da plataforma.
 *
 * Ordem: auditoria primeiro (se falhar, nada muda), depois o período em
 * `subscriptions` (usado pelo vencimento automático) e por fim o plano da
 * empresa. Uma falha depois da auditoria deixa o registro do pagamento e o
 * erro volta ao administrador — reenviar cria um novo registro, o que é
 * seguro (cada pagamento é uma assinatura própria).
 */
export const grantFounderPlan = createServerFn({ method: "POST" })
  .middleware([requireActiveSession])
  .inputValidator((input) => FounderPlanInputSchema.parse(input))
  .handler(async ({ data, context }) => {
    const { userId, claims } = context;
    if (!(await isPlatformAdminUser({ userId, claims, supabase: context.supabase })))
      throw new Error("forbidden");
    const supabaseAdmin = await loadAdmin();

    const { data: tenant, error: tenantError } = await supabaseAdmin
      .from("tenants")
      .select("id, name, plan")
      .eq("id", data.tenantId)
      .maybeSingle();
    if (tenantError) throw dbError("grantFounderPlan", tenantError);
    if (!tenant) throw new Error("tenant_not_found");

    const grant = planFounderGrant({
      input: data,
      adminUserId: userId,
      tenant: { name: tenant.name, plan: tenant.plan },
      grantId: crypto.randomUUID(),
      now: new Date(),
    });

    const { error: auditError } = await supabaseAdmin
      .from("subscription_audit_log")
      .insert(grant.auditRow);
    if (auditError) throw dbError("grantFounderPlan", auditError);

    const { error: subError } = await supabaseAdmin
      .from("subscriptions")
      .insert(grant.subscriptionRow);
    if (subError) throw dbError("grantFounderPlan", subError);

    const { error: updateError } = await supabaseAdmin
      .from("tenants")
      .update(grant.tenantUpdate)
      .eq("id", data.tenantId);
    if (updateError) throw dbError("grantFounderPlan", updateError);

    return {
      tenantId: data.tenantId,
      plan: data.plan,
      periodEnd: grant.periodEnd.toISOString(),
      subscriptionId: grant.subscriptionId,
    };
  });

/** Últimos pagamentos de fundador registrados (para conferência do admin). */
export const listFounderGrants = createServerFn({ method: "GET" })
  .middleware([requireActiveSession])
  .handler(async ({ context }) => {
    const { userId, claims } = context;
    if (!(await isPlatformAdminUser({ userId, claims, supabase: context.supabase })))
      throw new Error("forbidden");
    const supabaseAdmin = await loadAdmin();
    const { data: rows, error } = await supabaseAdmin
      .from("subscription_audit_log")
      .select("id, created_at, metadata")
      .eq("action", FOUNDER_AUDIT_ACTION)
      .order("created_at", { ascending: false })
      .limit(20);
    if (error) throw dbError("listFounderGrants", error);
    return (rows ?? []).flatMap((r) => {
      const parsed = FounderGrantMetadataSchema.safeParse(r.metadata);
      return parsed.success ? [{ id: r.id, createdAt: r.created_at, ...parsed.data }] : [];
    });
  });

/** Returns whether the current user is a platform admin. */
export const getIsPlatformAdmin = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { userId, claims } = context;
    return {
      isPlatformAdmin: await isPlatformAdminUser({ userId, claims, supabase: context.supabase }),
    };
  });

/**
 * Create a Stripe Checkout Session for the requested plan.
 * Requires STRIPE_SECRET_KEY + STRIPE_PRICE_PRO/PREMIUM secrets.
 */
export const createStripeCheckout = createServerFn({ method: "POST" })
  .middleware([requireActiveSession])
  .inputValidator((input) => CheckoutInputSchema.parse(input))
  .handler(async ({ data, context }) => {
    const stripeKey = process.env.STRIPE_SECRET_KEY;
    if (!stripeKey) throw new Error("billing_not_configured: missing STRIPE_SECRET_KEY");
    const priceEnv = PLAN_TO_STRIPE_ENV[data.plan][data.interval];
    const priceId = process.env[priceEnv];
    if (!priceId) throw new Error(`billing_not_configured: missing ${priceEnv}`);

    const { supabase, userId, claims } = context;
    const tenantId = await requireTenantBillingAdmin(supabase, userId);

    const origin = originFromHeader();
    const params = new URLSearchParams();
    params.set("mode", "subscription");
    params.set("line_items[0][price]", priceId);
    params.set("line_items[0][quantity]", "1");
    params.set("success_url", `${origin}/settings/billing?checkout=success`);
    params.set("cancel_url", `${origin}/settings/billing?checkout=cancel`);
    params.set("client_reference_id", tenantId);
    params.set("customer_email", String(claims.email ?? ""));
    params.set("metadata[tenant_id]", tenantId);
    params.set("metadata[plan]", data.plan);
    params.set("subscription_data[metadata][tenant_id]", tenantId);
    params.set("subscription_data[metadata][plan]", data.plan);
    params.set("metadata[interval]", data.interval);
    // Preço de lançamento no Stripe = cupom configurado no painel (30% por 12 meses).
    const launchCoupon = process.env.STRIPE_LAUNCH_COUPON_ID?.trim();
    if (launchCoupon && (await isLaunchEligible())) {
      params.set("discounts[0][coupon]", launchCoupon);
    }

    const r = await fetch("https://api.stripe.com/v1/checkout/sessions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${stripeKey}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: params.toString(),
    });
    const json = (await r.json()) as { id?: string; url?: string; error?: { message?: string } };
    if (!r.ok || !json.url) throw new Error(json.error?.message ?? "stripe_checkout_failed");
    return { url: json.url, sessionId: json.id };
  });

/**
 * Create a Mercado Pago Preference for the requested plan (one-shot recurring).
 * Requires MP_ACCESS_TOKEN secret.
 */
export const createMpPreference = createServerFn({ method: "POST" })
  .middleware([requireActiveSession])
  .inputValidator((input) => CheckoutInputSchema.parse(input))
  .handler(async ({ data, context }) => {
    const token = process.env.MERCADO_PAGO_ACCESS_TOKEN || process.env.MP_ACCESS_TOKEN;
    if (!token)
      throw new Error(
        "billing_not_configured: missing MERCADO_PAGO_ACCESS_TOKEN / MP_ACCESS_TOKEN",
      );

    const { supabase, userId, claims } = context;
    const tenantId = await requireTenantBillingAdmin(supabase, userId);

    const origin = originFromHeader();
    const launch = await isLaunchEligible();
    const price = planCharge(data.plan, data.interval, launch);
    const periodLabel = data.interval === "yearly" ? "assinatura anual" : "assinatura mensal";

    const r = await fetch("https://api.mercadopago.com/checkout/preferences", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        items: [
          {
            title: `EletricAI ${data.plan.toUpperCase()} — ${periodLabel}${launch ? " (preço de lançamento)" : ""}`,
            quantity: 1,
            currency_id: "BRL",
            unit_price: price,
          },
        ],
        payer: { email: String(claims.email ?? "") },
        external_reference: `${tenantId}:${data.plan}:${data.interval}`,
        metadata: { tenant_id: tenantId, plan: data.plan, interval: data.interval, launch },
        back_urls: {
          success: `${origin}/settings/billing?mp=success`,
          failure: `${origin}/settings/billing?mp=failure`,
          pending: `${origin}/settings/billing?mp=pending`,
        },
        auto_return: "approved",
        notification_url: `${origin}/api/public/mp/webhook`,
      }),
    });
    const json = (await r.json()) as {
      id?: string;
      init_point?: string;
      sandbox_init_point?: string;
      message?: string;
    };
    if (!r.ok || !(json.init_point || json.sandbox_init_point)) {
      throw new Error(json.message ?? "mp_preference_failed");
    }
    return {
      url: json.init_point ?? json.sandbox_init_point!,
      preferenceId: json.id,
    };
  });

/** Cancel current Stripe subscription (sets cancel_at_period_end=true). */
export const cancelSubscription = createServerFn({ method: "POST" })
  .middleware([requireActiveSession])
  .handler(async ({ context }) => {
    const stripeKey = process.env.STRIPE_SECRET_KEY;
    if (!stripeKey) throw new Error("billing_not_configured: missing STRIPE_SECRET_KEY");

    const { supabase, userId } = context;
    const tenantId = await requireTenantBillingAdmin(supabase, userId);

    const supabaseAdmin = await loadAdmin();
    const { data: tenant } = await supabaseAdmin
      .from("tenants")
      .select("stripe_subscription_id")
      .eq("id", tenantId)
      .maybeSingle();
    const subId = tenant?.stripe_subscription_id;
    if (!subId) throw new Error("no_active_subscription");

    const params = new URLSearchParams({ cancel_at_period_end: "true" });
    const r = await fetch(`https://api.stripe.com/v1/subscriptions/${subId}`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${stripeKey}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: params.toString(),
    });
    if (!r.ok) {
      const j = (await r.json()) as { error?: { message?: string } };
      throw new Error(j.error?.message ?? "stripe_cancel_failed");
    }
    return { ok: true };
  });
