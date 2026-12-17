import { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { getIsPlatformAdmin } from "@/lib/billing.functions";
import { modeForScope, useProductScopeStore } from "@/lib/product-scope";
import { useEditorStore } from "@/lib/editor/store";

/**
 * Confere no servidor se o usuário é admin da plataforma e ajusta o escopo do
 * produto. Falha ou resposta ausente mantém o escopo NR-10 (fail-closed da
 * navegação; as permissões reais continuam no servidor e no RLS).
 * Também tira o workspace de um editor congelado (ex.: última aba era Ladder).
 */
export function ProductScopeSync() {
  const adminFn = useServerFn(getIsPlatformAdmin);
  const { data, status } = useQuery({
    // Mesma chave usada em /settings: uma só consulta por sessão.
    queryKey: ["settings", "is-platform-admin"],
    queryFn: () => adminFn({}),
    staleTime: 5 * 60_000,
    retry: false,
  });
  const setPlatformAdmin = useProductScopeStore((s) => s.setPlatformAdmin);
  const scope = useProductScopeStore((s) => s.scope);
  const activeMode = useEditorStore((s) => s.activeMode);
  const setActiveMode = useEditorStore((s) => s.setActiveMode);

  useEffect(() => {
    setPlatformAdmin(data?.isPlatformAdmin === true);
  }, [data, setPlatformAdmin]);

  // Só depois da resposta: o admin não pode ser tirado do Ladder enquanto carrega.
  const settled = status !== "pending";
  useEffect(() => {
    if (!settled) return;
    const next = modeForScope(activeMode, scope);
    if (next !== activeMode) setActiveMode(next);
  }, [activeMode, scope, setActiveMode, settled]);

  return null;
}
