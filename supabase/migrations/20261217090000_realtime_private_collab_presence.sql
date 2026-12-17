-- Colaboração em tempo real em canal PRIVADO por organização.
--
-- Contexto (auditoria 2026-12-17, achado D-1): o editor usava o canal público
-- `diagram:v2:<projectId>`, sem RLS, e aplicava comandos recebidos de qualquer
-- pessoa com a chave pública. O app passou a usar o canal privado
-- `tenant:<tenant_id>:diagram:<project_id>`.
--
-- O BROADCAST nesse tópico já é autorizado pelas policies existentes
-- (migration 20260524003400: extension = 'broadcast' e tópico do tenant).
-- Esta migration acrescenta só a PRESENÇA (lista de quem está no projeto) no
-- mesmo escopo: membros da organização ativa do usuário. Sem ela, o canal
-- privado continua funcionando para comandos; apenas a lista de presença fica
-- vazia.
--
-- Idempotente; não remove nenhuma policy existente.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
             WHERE n.nspname = 'public' AND p.proname = 'get_user_tenant_id')
     AND EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
                 WHERE n.nspname = 'realtime' AND c.relname = 'messages') THEN

    IF NOT EXISTS (SELECT 1 FROM pg_policies
                   WHERE schemaname = 'realtime' AND tablename = 'messages'
                     AND policyname = 'Tenant members can track presence on tenant topics') THEN
      EXECUTE $pol$
        CREATE POLICY "Tenant members can track presence on tenant topics"
          ON realtime.messages
          FOR INSERT TO authenticated
          WITH CHECK (
            extension = 'presence'
            AND topic LIKE ('tenant:' || (SELECT public.get_user_tenant_id())::text || ':%')
          )
      $pol$;
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_policies
                   WHERE schemaname = 'realtime' AND tablename = 'messages'
                     AND policyname = 'Tenant members can read presence on tenant topics') THEN
      EXECUTE $pol$
        CREATE POLICY "Tenant members can read presence on tenant topics"
          ON realtime.messages
          FOR SELECT TO authenticated
          USING (
            extension = 'presence'
            AND topic LIKE ('tenant:' || (SELECT public.get_user_tenant_id())::text || ':%')
          )
      $pol$;
    END IF;
  END IF;
END $$;
