-- =============================================================================
-- Fechamento da cadeia de migrations para banco NOVO (RISK-014)
-- =============================================================================
-- Contexto: as migrations de maio a outubro de 2026 criam políticas, índices e
-- chaves estrangeiras "somente se a tabela existir", mas as tabelas centrais só
-- nascem em 20261014201000_core_tables_ddl. Num banco vazio, um único passe da
-- cadeia pula esses objetos em silêncio. Verificado em replay local (Postgres 16
-- com stubs de auth/storage/realtime) em 2026-12-17.
--
-- Esta migration cria SOMENTE os objetos de estado final que faltavam. NÃO
-- recria as políticas antigas e permissivas do dump de setembro: o endurecimento
-- posterior (gate4_3, 20261116*) já as substituiu.
--
-- Idempotente: em um banco que já tem os objetos (ex.: o projeto antigo), nada
-- muda. Itens deliberadamente fora:
--   * índices únicos de webhook (as PKs de stripe_webhook_events/mp_webhook_processed
--     já garantem a idempotência);
--   * tenant_has_feature (SECURITY DEFINER sem uso no app nem em política);
--   * gatilhos duplicados anti-escalação em profiles (profiles_prevent_escalation
--     já existe);
--   * invites.token: legível só por owner/admin da empresa via RLS — o admin
--     precisa do link do convite; o aceite usa service role.
-- =============================================================================

-- 1) tenants: membros não leem os identificadores do Stripe ------------------
-- O app só lê stripe_customer_id/stripe_subscription_id pelo cliente admin
-- (billing.functions.ts). A leitura passa a ser por coluna.
DO $$
DECLARE
  v_cols text;
BEGIN
  IF to_regclass('public.tenants') IS NULL THEN
    RETURN;
  END IF;

  SELECT string_agg(quote_ident(column_name), ', ' ORDER BY ordinal_position)
    INTO v_cols
    FROM information_schema.columns
   WHERE table_schema = 'public'
     AND table_name = 'tenants'
     AND column_name NOT IN ('stripe_customer_id', 'stripe_subscription_id');

  REVOKE SELECT ON public.tenants FROM anon, authenticated;
  EXECUTE format('GRANT SELECT (%s) ON public.tenants TO authenticated', v_cols);
END $$;

-- 2) Função de gatilho não é chamável por clientes ---------------------------
DO $$
BEGIN
  IF to_regprocedure('public.update_updated_at()') IS NOT NULL THEN
    REVOKE EXECUTE ON FUNCTION public.update_updated_at() FROM PUBLIC, anon, authenticated;
    GRANT EXECUTE ON FUNCTION public.update_updated_at() TO service_role;
  END IF;
END $$;

-- 3) Chaves estrangeiras de tabelas criadas antes do DDL central -------------
DO $$
DECLARE
  fk record;
BEGIN
  FOR fk IN
    SELECT * FROM (VALUES
      ('ai_electrical_config',          'ai_electrical_config_tenant_id_fkey',           'FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE'),
      ('ai_status_events',              'ai_status_events_tenant_id_fkey',               'FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE'),
      ('notifications',                 'notifications_tenant_id_fkey',                  'FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE'),
      ('tenant_settings',               'tenant_settings_tenant_id_fkey',                'FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE'),
      ('electrical_simulation_results', 'electrical_simulation_results_project_id_fkey', 'FOREIGN KEY (project_id) REFERENCES public.projects(id) ON DELETE CASCADE'),
      ('test_scenarios',                'test_scenarios_project_id_fkey',                'FOREIGN KEY (project_id) REFERENCES public.projects(id) ON DELETE CASCADE'),
      ('unifilar_ladder_mapping',       'unifilar_ladder_mapping_project_id_fkey',       'FOREIGN KEY (project_id) REFERENCES public.projects(id) ON DELETE CASCADE'),
      ('project_bom_items',             'project_bom_items_component_id_fkey',           'FOREIGN KEY (component_id) REFERENCES public.catalog_components(id) ON DELETE SET NULL')
    ) AS t(tbl, conname, def)
  LOOP
    CONTINUE WHEN to_regclass('public.' || fk.tbl) IS NULL;
    CONTINUE WHEN EXISTS (
      SELECT 1 FROM pg_constraint
       WHERE conname = fk.conname AND conrelid = ('public.' || fk.tbl)::regclass
    );
    BEGIN
      EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s', fk.tbl, fk.conname, fk.def);
    EXCEPTION WHEN foreign_key_violation THEN
      -- Banco com dados órfãos: cria sem validar o legado e avisa.
      EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s NOT VALID', fk.tbl, fk.conname, fk.def);
      RAISE WARNING 'FK % criada NOT VALID: há linhas órfãs em %', fk.conname, fk.tbl;
    END;
  END LOOP;
END $$;

-- 4) Índices do catálogo e de projetos ---------------------------------------
DO $$
BEGIN
  IF to_regclass('public.catalog_components') IS NOT NULL THEN
    CREATE INDEX IF NOT EXISTS idx_catalog_components_etim_class
      ON public.catalog_components (etim_class);
    CREATE INDEX IF NOT EXISTS idx_catalog_components_rated_current_a
      ON public.catalog_components (rated_current_a);
    CREATE INDEX IF NOT EXISTS idx_catalog_components_rated_voltage_v
      ON public.catalog_components (rated_voltage_v);
    BEGIN
      CREATE UNIQUE INDEX IF NOT EXISTS uq_catalog_components_manufacturer_part
        ON public.catalog_components (manufacturer_id, part_number);
    EXCEPTION WHEN unique_violation THEN
      RAISE WARNING 'uq_catalog_components_manufacturer_part não criado: há peças duplicadas por fabricante';
    END;
  END IF;
  IF to_regclass('public.projects') IS NOT NULL THEN
    CREATE INDEX IF NOT EXISTS idx_projects_client ON public.projects (client_id);
  END IF;
END $$;

-- 5) Storage: logos de clientes por empresa ----------------------------------
-- Caminho: <tenant_id>/<arquivo>. Leitura por membro; escrita owner/admin/engineer.
DO $$
BEGIN
  IF to_regclass('storage.objects') IS NULL OR to_regclass('public.tenant_memberships') IS NULL THEN
    RETURN;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects'
                  AND policyname = 'client-logos read by tenant members') THEN
    CREATE POLICY "client-logos read by tenant members" ON storage.objects
      FOR SELECT TO authenticated
      USING (
        bucket_id = 'client-logos'
        AND EXISTS (
          SELECT 1 FROM public.tenant_memberships tm
           WHERE tm.user_id = (SELECT auth.uid())
             AND tm.tenant_id::text = (storage.foldername(name))[1]
        )
      );
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects'
                  AND policyname = 'client-logos insert by tenant members') THEN
    CREATE POLICY "client-logos insert by tenant members" ON storage.objects
      FOR INSERT TO authenticated
      WITH CHECK (
        bucket_id = 'client-logos'
        AND EXISTS (
          SELECT 1 FROM public.tenant_memberships tm
           WHERE tm.user_id = (SELECT auth.uid())
             AND tm.tenant_id::text = (storage.foldername(name))[1]
             AND tm.role = ANY (ARRAY['owner', 'admin', 'engineer'])
        )
      );
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects'
                  AND policyname = 'client-logos update by tenant members') THEN
    CREATE POLICY "client-logos update by tenant members" ON storage.objects
      FOR UPDATE TO authenticated
      USING (
        bucket_id = 'client-logos'
        AND EXISTS (
          SELECT 1 FROM public.tenant_memberships tm
           WHERE tm.user_id = (SELECT auth.uid())
             AND tm.tenant_id::text = (storage.foldername(name))[1]
             AND tm.role = ANY (ARRAY['owner', 'admin', 'engineer'])
        )
      )
      WITH CHECK (
        bucket_id = 'client-logos'
        AND EXISTS (
          SELECT 1 FROM public.tenant_memberships tm
           WHERE tm.user_id = (SELECT auth.uid())
             AND tm.tenant_id::text = (storage.foldername(name))[1]
             AND tm.role = ANY (ARRAY['owner', 'admin', 'engineer'])
        )
      );
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects'
                  AND policyname = 'client-logos delete by tenant members') THEN
    CREATE POLICY "client-logos delete by tenant members" ON storage.objects
      FOR DELETE TO authenticated
      USING (
        bucket_id = 'client-logos'
        AND EXISTS (
          SELECT 1 FROM public.tenant_memberships tm
           WHERE tm.user_id = (SELECT auth.uid())
             AND tm.tenant_id::text = (storage.foldername(name))[1]
             AND tm.role = ANY (ARRAY['owner', 'admin', 'engineer'])
        )
      );
  END IF;
END $$;

-- 6) Realtime: broadcast só em tópicos do próprio usuário ou da própria empresa
-- Necessário para o canal privado da colaboração (tenant:<id>:diagram:<projeto>).
DO $$
BEGIN
  IF to_regclass('realtime.messages') IS NULL THEN
    RETURN;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'realtime' AND tablename = 'messages'
                  AND policyname = 'Authenticated users can read scoped channels') THEN
    CREATE POLICY "Authenticated users can read scoped channels" ON realtime.messages
      FOR SELECT TO authenticated
      USING (
        realtime.messages.extension = 'broadcast'
        AND (
          realtime.messages.topic LIKE 'user:' || (SELECT auth.uid())::text || ':%'
          OR realtime.messages.topic LIKE 'tenant:' || (SELECT public.get_user_tenant_id())::text || ':%'
        )
      );
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'realtime' AND tablename = 'messages'
                  AND policyname = 'Authenticated users can broadcast scoped channels') THEN
    CREATE POLICY "Authenticated users can broadcast scoped channels" ON realtime.messages
      FOR INSERT TO authenticated
      WITH CHECK (
        realtime.messages.extension = 'broadcast'
        AND (
          realtime.messages.topic LIKE 'user:' || (SELECT auth.uid())::text || ':%'
          OR realtime.messages.topic LIKE 'tenant:' || (SELECT public.get_user_tenant_id())::text || ':%'
        )
      );
  END IF;
END $$;

-- 7) Publicação Realtime dos alertas e da fila de comandos IoT ---------------
DO $$
DECLARE
  v_tbl text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    RETURN;
  END IF;
  FOREACH v_tbl IN ARRAY ARRAY['iot_alerts', 'iot_command_log'] LOOP
    CONTINUE WHEN to_regclass('public.' || v_tbl) IS NULL;
    CONTINUE WHEN EXISTS (
      SELECT 1 FROM pg_publication_tables
       WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = v_tbl
    );
    EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', v_tbl);
  END LOOP;
END $$;
