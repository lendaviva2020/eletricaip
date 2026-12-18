-- Isolamento entre empresas: o dono de A não lê nem altera nada de B.
-- Controles POSITIVOS (A enxerga o que é seu) provam que o teste não passa
-- só porque tudo está bloqueado.
\set A_OWNER '11111111-1111-1111-1111-111111111111'
\set A_VIEWER '33333333-3333-3333-3333-333333333333'
\set B_OWNER '22222222-2222-2222-2222-222222222222'

SET ROLE authenticated;
SELECT rls_test.login(:'A_OWNER');

-- ── tenants ──────────────────────────────────────────────────────────────
SELECT rls_test.expect_count($q$SELECT count(*) FROM public.tenants$q$, 1,
  'tenants: A enxerga só a própria empresa');
SELECT rls_test.expect_count(
  $q$SELECT count(*) FROM public.tenants WHERE id = 'bbbbbbbb-0000-0000-0000-000000000002'$q$, 0,
  'tenants: A não lê a empresa B');
SELECT rls_test.expect_blocked(
  $q$UPDATE public.tenants SET name = 'invadida' WHERE id = 'bbbbbbbb-0000-0000-0000-000000000002'$q$,
  'tenants: A não renomeia B');
SELECT rls_test.expect_blocked(
  $q$UPDATE public.tenants SET plan = 'premium' WHERE id = 'aaaaaaaa-0000-0000-0000-000000000001'$q$,
  'tenants: A não muda o próprio plano sem pagar');
SELECT rls_test.expect_privilege_denied(
  $q$SELECT stripe_customer_id FROM public.tenants$q$,
  'tenants: A não lê o id do cliente no Stripe');

-- ── projects ─────────────────────────────────────────────────────────────
SELECT rls_test.expect_count($q$SELECT count(*) FROM public.projects$q$, 1,
  'projects: A enxerga só o próprio projeto');
SELECT rls_test.expect_blocked(
  $q$INSERT INTO public.projects (tenant_id, name, created_by)
     VALUES ('bbbbbbbb-0000-0000-0000-000000000002', 'plantado', '11111111-1111-1111-1111-111111111111')$q$,
  'projects: A não cria projeto dentro de B');
SELECT rls_test.expect_blocked(
  $q$UPDATE public.projects SET name = 'invadido' WHERE id = 'b0000000-0000-0000-0000-00000000000b'$q$,
  'projects: A não altera projeto de B');
SELECT rls_test.expect_blocked(
  $q$DELETE FROM public.projects WHERE id = 'b0000000-0000-0000-0000-00000000000b'$q$,
  'projects: A não apaga projeto de B');
SELECT rls_test.expect_blocked(
  $q$UPDATE public.projects SET tenant_id = 'bbbbbbbb-0000-0000-0000-000000000002'
     WHERE id = 'a0000000-0000-0000-0000-00000000000a'$q$,
  'projects: A não move o próprio projeto para B');

-- ── diagrams ─────────────────────────────────────────────────────────────
SELECT rls_test.expect_count($q$SELECT count(*) FROM public.diagrams$q$, 1,
  'diagrams: A enxerga só o próprio diagrama');
SELECT rls_test.expect_blocked(
  $q$INSERT INTO public.diagrams (project_id, name) VALUES ('b0000000-0000-0000-0000-00000000000b', 'x')$q$,
  'diagrams: A não cria diagrama em projeto de B');
SELECT rls_test.expect_blocked(
  $q$UPDATE public.diagrams SET canvas_data = '{"x":1}' WHERE id = 'b1000000-0000-0000-0000-00000000000b'$q$,
  'diagrams: A não altera diagrama de B');
SELECT rls_test.expect_blocked(
  $q$DELETE FROM public.diagrams WHERE id = 'b1000000-0000-0000-0000-00000000000b'$q$,
  'diagrams: A não apaga diagrama de B');

-- ── project_versions ─────────────────────────────────────────────────────
SELECT rls_test.expect_count($q$SELECT count(*) FROM public.project_versions$q$, 1,
  'project_versions: A enxerga só as próprias versões');
SELECT rls_test.expect_blocked(
  $q$INSERT INTO public.project_versions (project_id, version_number, created_by)
     VALUES ('b0000000-0000-0000-0000-00000000000b', 2, '11111111-1111-1111-1111-111111111111')$q$,
  'project_versions: A não grava versão em projeto de B');
SELECT rls_test.expect_blocked(
  $q$UPDATE public.project_versions SET snapshot = '{"x":1}'
     WHERE project_id = 'b0000000-0000-0000-0000-00000000000b'$q$,
  'project_versions: A não altera versão de B');

-- ── tenant_memberships ───────────────────────────────────────────────────
SELECT rls_test.expect_count($q$SELECT count(*) FROM public.tenant_memberships$q$, 2,
  'tenant_memberships: A enxerga só os membros da própria empresa');
SELECT rls_test.expect_blocked(
  $q$INSERT INTO public.tenant_memberships (tenant_id, user_id, role)
     VALUES ('bbbbbbbb-0000-0000-0000-000000000002', '11111111-1111-1111-1111-111111111111', 'owner')$q$,
  'tenant_memberships: A não se coloca como dono de B');
SELECT rls_test.expect_blocked(
  $q$UPDATE public.tenant_memberships SET role = 'viewer'
     WHERE tenant_id = 'bbbbbbbb-0000-0000-0000-000000000002'$q$,
  'tenant_memberships: A não rebaixa membros de B');
SELECT rls_test.expect_blocked(
  $q$DELETE FROM public.tenant_memberships WHERE tenant_id = 'bbbbbbbb-0000-0000-0000-000000000002'$q$,
  'tenant_memberships: A não remove membros de B');

-- Uso legítimo: o dono de A gerencia a própria equipe (tela Equipe).
-- RLS-01: as policies de INSERT/UPDATE/DELETE consultam tenant_memberships
-- dentro da própria policy → Postgres recusa com 42P17 (recursão infinita).
-- Remover membro e alterar papel falham para todos; correção exige migration.
SELECT rls_test.expect_allowed(
  $q$UPDATE public.tenant_memberships SET role = 'engineer'
     WHERE user_id = '33333333-3333-3333-3333-333333333333'$q$,
  'tenant_memberships: dono de A altera o papel de um membro de A', 'RLS-01');
SELECT rls_test.expect_allowed(
  $q$DELETE FROM public.tenant_memberships WHERE user_id = '33333333-3333-3333-3333-333333333333'$q$,
  'tenant_memberships: dono de A remove um membro de A', 'RLS-01');
SELECT rls_test.expect_allowed(
  $q$UPDATE public.tenants SET name = 'Empresa A renomeada' WHERE id = 'aaaaaaaa-0000-0000-0000-000000000001'$q$,
  'tenants: dono de A renomeia a própria empresa');
SELECT rls_test.expect_allowed(
  $q$UPDATE public.projects SET name = 'Projeto A2' WHERE id = 'a0000000-0000-0000-0000-00000000000a'$q$,
  'projects: dono de A renomeia o próprio projeto');

-- ── subscriptions ────────────────────────────────────────────────────────
SELECT rls_test.expect_count($q$SELECT count(*) FROM public.subscriptions$q$, 1,
  'subscriptions: dono de A lê só a assinatura de A');
SELECT rls_test.expect_blocked(
  $q$UPDATE public.subscriptions SET plan = 'premium'$q$,
  'subscriptions: A não altera assinatura (nem a própria)');
SELECT rls_test.expect_blocked(
  $q$INSERT INTO public.subscriptions (tenant_id, plan, status)
     VALUES ('aaaaaaaa-0000-0000-0000-000000000001', 'premium', 'active')$q$,
  'subscriptions: A não cria assinatura para si');

-- ── audit_logs ───────────────────────────────────────────────────────────
SELECT rls_test.expect_count(
  $q$SELECT count(*) FROM public.audit_logs WHERE tenant_id = 'bbbbbbbb-0000-0000-0000-000000000002'$q$, 0,
  'audit_logs: A não lê a auditoria de B');
SELECT rls_test.expect_blocked(
  $q$INSERT INTO public.audit_logs (tenant_id, user_id, action, resource_type, chain_hash)
     VALUES ('aaaaaaaa-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111', 'FAKE', 'x', 'h')$q$,
  'audit_logs: cliente não escreve na trilha de auditoria');
SELECT rls_test.expect_blocked(
  $q$DELETE FROM public.audit_logs$q$,
  'audit_logs: cliente não apaga a trilha de auditoria');

-- ── invites ──────────────────────────────────────────────────────────────
SELECT rls_test.expect_count($q$SELECT count(*) FROM public.invites$q$, 1,
  'invites: dono de A lê só os convites de A');
SELECT rls_test.expect_blocked(
  $q$INSERT INTO public.invites (tenant_id, email, role, token, expires_at)
     VALUES ('bbbbbbbb-0000-0000-0000-000000000002', 'x@exemplo.test', 'owner', 't', now() + interval '1 day')$q$,
  'invites: A não cria convite para entrar em B');
SELECT rls_test.expect_blocked(
  $q$UPDATE public.invites SET role = 'owner' WHERE tenant_id = 'bbbbbbbb-0000-0000-0000-000000000002'$q$,
  'invites: A não altera convite de B');

-- ── papel dentro da própria empresa (visualizador de A) ─────────────────
SELECT rls_test.login(:'A_VIEWER');
SELECT rls_test.expect_count($q$SELECT count(*) FROM public.projects$q$, 1,
  'viewer de A enxerga o projeto da empresa');
SELECT rls_test.expect_count($q$SELECT count(*) FROM public.subscriptions$q$, 0,
  'viewer de A não lê a assinatura (só dono/admin)');
SELECT rls_test.expect_count($q$SELECT count(*) FROM public.invites$q$, 0,
  'viewer de A não lê convites (só dono/admin)');
SELECT rls_test.expect_blocked(
  $q$UPDATE public.tenant_memberships SET role = 'owner'
     WHERE user_id = '33333333-3333-3333-3333-333333333333'$q$,
  'viewer de A não se promove a dono');
SELECT rls_test.expect_blocked(
  $q$UPDATE public.tenants SET name = 'x'$q$,
  'viewer de A não renomeia a empresa');

-- ── dono de B: enxerga o que é seu (controle positivo do lado B) ─────────
SELECT rls_test.login(:'B_OWNER');
SELECT rls_test.expect_count($q$SELECT count(*) FROM public.projects$q$, 1,
  'dono de B enxerga o próprio projeto');
SELECT rls_test.expect_count(
  $q$SELECT count(*) FROM public.projects WHERE tenant_id = 'aaaaaaaa-0000-0000-0000-000000000001'$q$, 0,
  'dono de B não lê projetos de A');

-- ── visitante sem login (anon) ───────────────────────────────────────────
RESET ROLE;
SELECT set_config('request.jwt.claims', '', false);
SET ROLE anon;
SELECT rls_test.expect_count(format('SELECT count(*) FROM public.%I', t), 0,
  format('anon: não lê %s', t))
FROM unnest(ARRAY['tenants', 'projects', 'diagrams', 'project_versions', 'tenant_memberships',
                  'subscriptions', 'audit_logs', 'invites']) AS t;

-- ── conferência final como superusuário: nada de B mudou ─────────────────
RESET ROLE;
SELECT CASE
  WHEN (SELECT name FROM public.tenants WHERE id = 'bbbbbbbb-0000-0000-0000-000000000002') = 'Empresa B'
   AND (SELECT plan FROM public.tenants WHERE id = 'aaaaaaaa-0000-0000-0000-000000000001') = 'pro'
   AND (SELECT name FROM public.projects WHERE id = 'b0000000-0000-0000-0000-00000000000b') = 'Projeto B'
   AND (SELECT tenant_id FROM public.projects WHERE id = 'a0000000-0000-0000-0000-00000000000a')
       = 'aaaaaaaa-0000-0000-0000-000000000001'
   AND (SELECT count(*) FROM public.tenant_memberships WHERE tenant_id = 'bbbbbbbb-0000-0000-0000-000000000002') = 1
   AND (SELECT count(*) FROM public.audit_logs) = 2
   AND (SELECT count(*) FROM public.subscriptions) = 2
  THEN rls_test.ok('conferência: dados de B e plano de A intactos')
  ELSE rls_test.fail('conferência: dados de B e plano de A intactos', 'algum dado mudou')
END;
