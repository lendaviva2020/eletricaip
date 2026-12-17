/**
 * Escopo do produto vendido (decisão D6 da diretoria, P1-2).
 *
 * - `nr10`: "ElétricAi Unifilar NR-10". Navegação só com o que é vendido:
 *   Unifilar/Multifilar, Projetos, Cálculos, Clientes e Configurações.
 * - `full`: tudo (admin da plataforma ou `VITE_PRODUCT_SCOPE=full`).
 *
 * Congelado NÃO é apagado: as rotas e editores continuam no código e
 * acessíveis por URL; só saem da navegação. Assim reabrir um módulo para um
 * piloto é trocar o escopo, sem reescrever nada.
 */
import { create } from "zustand";
import type { WorkspaceMode } from "@/lib/workspace-data";

export type ProductScope = "nr10" | "full";

/** Editores do workspace no produto NR-10. */
export const NR10_WORKSPACE_MODES: ReadonlySet<WorkspaceMode> = new Set<WorkspaceMode>([
  "unifilar",
  "multifilar",
]);

/** Itens da barra lateral congelados no produto NR-10 (chaves de `app-sidebar`). */
export const NR10_HIDDEN_NAV_KEYS: ReadonlySet<string> = new Set(["ai", "analytics", "documents"]);

/** Rotas congeladas no produto NR-10 (barra lateral, paleta de comandos, configurações). */
export const NR10_HIDDEN_ROUTES: ReadonlySet<string> = new Set([
  "/ai",
  "/analytics",
  "/documents",
  "/realtime",
  "/settings/integrations",
  "/settings/protocols",
  "/settings/edge-fleet",
  "/settings/observability",
]);

/** Lê o escopo forçado pelo build; qualquer valor diferente de "full" é ignorado. */
export function scopeFromEnv(raw: unknown): ProductScope | null {
  return typeof raw === "string" && raw.trim().toLowerCase() === "full" ? "full" : null;
}

export function resolveProductScope(input: {
  isPlatformAdmin: boolean;
  envScope: ProductScope | null;
}): ProductScope {
  if (input.envScope === "full" || input.isPlatformAdmin) return "full";
  return "nr10";
}

export function isModeInScope(mode: WorkspaceMode, scope: ProductScope): boolean {
  return scope === "full" || NR10_WORKSPACE_MODES.has(mode);
}

export function isNavKeyInScope(key: string, scope: ProductScope): boolean {
  return scope === "full" || !NR10_HIDDEN_NAV_KEYS.has(key);
}

export function isRouteInScope(path: string, scope: ProductScope): boolean {
  return scope === "full" || !NR10_HIDDEN_ROUTES.has(path);
}

/** Modo que o workspace deve mostrar: um modo congelado cai no unifilar. */
export function modeForScope(mode: WorkspaceMode, scope: ProductScope): WorkspaceMode {
  return isModeInScope(mode, scope) ? mode : "unifilar";
}

const ENV_SCOPE = scopeFromEnv(import.meta.env.VITE_PRODUCT_SCOPE);

type ProductScopeState = {
  scope: ProductScope;
  setPlatformAdmin: (isPlatformAdmin: boolean) => void;
  /** Só para testes. */
  setScope: (scope: ProductScope) => void;
};

/**
 * Começa em `nr10` (ou `full` pelo build): quem compra nunca vê de relance o
 * que não comprou; o admin passa a `full` assim que o servidor confirma.
 */
export const useProductScopeStore = create<ProductScopeState>((set) => ({
  scope: resolveProductScope({ isPlatformAdmin: false, envScope: ENV_SCOPE }),
  setPlatformAdmin: (isPlatformAdmin) =>
    set({ scope: resolveProductScope({ isPlatformAdmin, envScope: ENV_SCOPE }) }),
  setScope: (scope) => set({ scope }),
}));

export function useProductScope(): ProductScope {
  return useProductScopeStore((s) => s.scope);
}
