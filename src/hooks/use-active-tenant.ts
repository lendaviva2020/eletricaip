import { useCallback, useEffect, useState } from "react";
import { listMyTenants, switchActiveTenant, type TenantSummary } from "@/lib/tenants.functions";
import { supabase } from "@/integrations/supabase/client";
import { z } from "zod";

const TenantListSchema = z.array(
  z.object({
    id: z.string(),
    name: z.string(),
    slug: z.string(),
    plan: z.string(),
    role: z.string(),
    isActive: z.boolean(),
  }),
);

/**
 * Lista de empresas validada: resposta inesperada do servidor (sessão
 * recusada, rede) vira erro exibível em vez de derrubar a tela.
 */
export function parseTenantList(raw: unknown): TenantSummary[] {
  const parsed = TenantListSchema.safeParse(raw);
  if (!parsed.success) throw new Error("Não foi possível carregar as empresas da sua conta.");
  return parsed.data;
}

export function useActiveTenant() {
  const [tenants, setTenants] = useState<TenantSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const { data: u } = await supabase.auth.getUser();
      if (!u.user) {
        setTenants([]);
        return;
      }
      setTenants(parseTenantList(await listMyTenants()));
    } catch (e) {
      setTenants([]);
      setError(e instanceof Error ? e.message : "Não foi possível carregar as empresas.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
    const { data: sub } = supabase.auth.onAuthStateChange(() => {
      void refresh();
    });
    return () => {
      sub.subscription.unsubscribe();
    };
  }, [refresh]);

  const active = tenants.find((t) => t.isActive) ?? tenants[0] ?? null;

  const switchTo = useCallback(
    async (tenantId: string) => {
      await switchActiveTenant({ data: { tenantId } });
      await refresh();
    },
    [refresh],
  );

  return { tenants, active, loading, error, refresh, switchTo };
}
