// Plano pago derivado do PREÇO cobrado no Stripe — PURO.
//
// O plano liberado ao cliente tem que corresponder ao que ele está pagando.
// `metadata.plan` é só uma etiqueta gravada na criação do checkout: não prova
// cobrança. A fonte da verdade é o `price.id` dos itens da assinatura, comparado
// com os preços configurados no servidor (as mesmas variáveis usadas para criar
// o checkout). Preço desconhecido → plano NÃO muda (fail-closed para receita e
// para acesso); nunca existe plano padrão.

export type StripePaidPlan = "basic" | "pro" | "premium";
export type StripeBillingInterval = "monthly" | "yearly";

/** Nome da variável de ambiente com o `price.id` de cada plano e intervalo. */
export const STRIPE_PRICE_ENV: Readonly<
  Record<StripePaidPlan, Readonly<Record<StripeBillingInterval, string>>>
> = {
  basic: { monthly: "VITE_STRIPE_PRICE_BASIC_MONTHLY", yearly: "VITE_STRIPE_PRICE_BASIC_YEARLY" },
  pro: { monthly: "VITE_STRIPE_PRICE_PRO_MONTHLY", yearly: "VITE_STRIPE_PRICE_PRO_YEARLY" },
  premium: {
    monthly: "VITE_STRIPE_PRICE_PREMIUM_MONTHLY",
    yearly: "VITE_STRIPE_PRICE_PREMIUM_YEARLY",
  },
};

export interface StripePriceMatch {
  readonly plan: StripePaidPlan;
  readonly interval: StripeBillingInterval;
  readonly priceId: string;
}

type EnvLike = Readonly<Record<string, string | undefined>>;

/**
 * Mapa inverso `price.id → plano`. Ids vazios são ignorados; o mesmo id
 * configurado para dois planos diferentes é AMBÍGUO e fica fora do mapa (não
 * se libera plano por palpite).
 */
export function buildStripePriceIndex(env: EnvLike): ReadonlyMap<string, StripePriceMatch> {
  const index = new Map<string, StripePriceMatch>();
  const ambiguous = new Set<string>();
  for (const plan of Object.keys(STRIPE_PRICE_ENV) as StripePaidPlan[]) {
    for (const interval of Object.keys(STRIPE_PRICE_ENV[plan]) as StripeBillingInterval[]) {
      const priceId = env[STRIPE_PRICE_ENV[plan][interval]]?.trim();
      if (!priceId) continue;
      const prev = index.get(priceId);
      if (prev && prev.plan !== plan) ambiguous.add(priceId);
      else if (!prev) index.set(priceId, { plan, interval, priceId });
    }
  }
  for (const id of ambiguous) index.delete(id);
  return index;
}

/** `price.id` de cada item de uma assinatura do Stripe (`items.data[].price.id`). */
export function subscriptionPriceIds(subscription: unknown): string[] {
  if (!isRecord(subscription)) return [];
  const items = subscription.items;
  if (!isRecord(items) || !Array.isArray(items.data)) return [];
  const ids: string[] = [];
  for (const item of items.data) {
    if (!isRecord(item)) continue;
    const price = item.price;
    const id = isRecord(price) ? price.id : typeof price === "string" ? price : undefined;
    if (typeof id === "string" && id.length > 0 && id.length <= 255) ids.push(id);
  }
  return ids;
}

export type StripePlanResolution =
  | { readonly ok: true; readonly match: StripePriceMatch }
  | {
      readonly ok: false;
      readonly reason: "no_items" | "unknown_price" | "multiple_plans";
      readonly priceIds: readonly string[];
    };

/**
 * Plano de uma assinatura pelos preços dos itens. Itens que não são plano
 * (ex.: usuário extra) são ignorados; dois planos diferentes na mesma
 * assinatura é inconsistência e não libera nada.
 */
export function resolvePlanFromSubscription(
  subscription: unknown,
  index: ReadonlyMap<string, StripePriceMatch>,
): StripePlanResolution {
  const priceIds = subscriptionPriceIds(subscription);
  if (priceIds.length === 0) return { ok: false, reason: "no_items", priceIds };
  const matches = priceIds
    .map((id) => index.get(id))
    .filter((m): m is StripePriceMatch => m !== undefined);
  if (matches.length === 0) return { ok: false, reason: "unknown_price", priceIds };
  const plans = new Set(matches.map((m) => m.plan));
  if (plans.size > 1) return { ok: false, reason: "multiple_plans", priceIds };
  return { ok: true, match: matches[0]! };
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}
