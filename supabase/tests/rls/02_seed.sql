-- Dados mínimos: duas empresas (A e B). Como superusuário (sem RLS).
--   A: dono (11…), visualizador (33…)
--   B: dono (22…)
RESET ROLE;
INSERT INTO auth.users (id, email) VALUES
  ('11111111-1111-1111-1111-111111111111', 'dono-a@exemplo.test'),
  ('33333333-3333-3333-3333-333333333333', 'leitor-a@exemplo.test'),
  ('22222222-2222-2222-2222-222222222222', 'dono-b@exemplo.test')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.tenants (id, name, slug, plan, stripe_customer_id) VALUES
  ('aaaaaaaa-0000-0000-0000-000000000001', 'Empresa A', 'empresa-a', 'pro', 'cus_A'),
  ('bbbbbbbb-0000-0000-0000-000000000002', 'Empresa B', 'empresa-b', 'pro', 'cus_B')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.profiles (id, tenant_id, role) VALUES
  ('11111111-1111-1111-1111-111111111111', 'aaaaaaaa-0000-0000-0000-000000000001', 'admin'),
  ('33333333-3333-3333-3333-333333333333', 'aaaaaaaa-0000-0000-0000-000000000001', 'viewer'),
  ('22222222-2222-2222-2222-222222222222', 'bbbbbbbb-0000-0000-0000-000000000002', 'admin')
ON CONFLICT (id) DO UPDATE SET tenant_id = EXCLUDED.tenant_id, role = EXCLUDED.role;

INSERT INTO public.tenant_memberships (tenant_id, user_id, role) VALUES
  ('aaaaaaaa-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111', 'owner'),
  ('aaaaaaaa-0000-0000-0000-000000000001', '33333333-3333-3333-3333-333333333333', 'viewer'),
  ('bbbbbbbb-0000-0000-0000-000000000002', '22222222-2222-2222-2222-222222222222', 'owner');

INSERT INTO public.projects (id, tenant_id, name, created_by) VALUES
  ('a0000000-0000-0000-0000-00000000000a', 'aaaaaaaa-0000-0000-0000-000000000001', 'Projeto A', '11111111-1111-1111-1111-111111111111'),
  ('b0000000-0000-0000-0000-00000000000b', 'bbbbbbbb-0000-0000-0000-000000000002', 'Projeto B', '22222222-2222-2222-2222-222222222222');

INSERT INTO public.diagrams (id, project_id, name) VALUES
  ('a1000000-0000-0000-0000-00000000000a', 'a0000000-0000-0000-0000-00000000000a', 'main'),
  ('b1000000-0000-0000-0000-00000000000b', 'b0000000-0000-0000-0000-00000000000b', 'main');

INSERT INTO public.project_versions (project_id, version_number, created_by) VALUES
  ('a0000000-0000-0000-0000-00000000000a', 1, '11111111-1111-1111-1111-111111111111'),
  ('b0000000-0000-0000-0000-00000000000b', 1, '22222222-2222-2222-2222-222222222222');

INSERT INTO public.subscriptions (tenant_id, plan, status) VALUES
  ('aaaaaaaa-0000-0000-0000-000000000001', 'pro', 'active'),
  ('bbbbbbbb-0000-0000-0000-000000000002', 'pro', 'active');

INSERT INTO public.audit_logs (tenant_id, user_id, action, resource_type, chain_hash) VALUES
  ('aaaaaaaa-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111', 'TEST', 'project', 'hash-a'),
  ('bbbbbbbb-0000-0000-0000-000000000002', '22222222-2222-2222-2222-222222222222', 'TEST', 'project', 'hash-b');

INSERT INTO public.invites (tenant_id, email, role, token, expires_at) VALUES
  ('aaaaaaaa-0000-0000-0000-000000000001', 'novo-a@exemplo.test', 'engineer', 'tok-a', now() + interval '7 days'),
  ('bbbbbbbb-0000-0000-0000-000000000002', 'novo-b@exemplo.test', 'engineer', 'tok-b', now() + interval '7 days');
