# Semana 1 — banco novo, produção e primeiros contatos (2026-12-17)

Plano de 30 dias: `docs/ESTRATEGIA_PRODUTO_2026-12-17.md`. Este arquivo diz o que já foi
feito no código e o que **só o dono pode fazer** (painéis e contas pagas), na ordem.

## 1. Estado do banco novo

| Item | Estado |
|---|---|
| Projeto Supabase `uphycxrpbzqhlhlcmlof` (Postgres 17, us-east-1) | criado, saudável, **vazio** |
| Cadeia de migrations recria o banco do zero | ✅ verificado em replay local (Postgres 16 + stubs de auth/storage/realtime): 117 tabelas e 32 funções esperadas pelo app, toda tabela com RLS e política |
| Lacunas de um banco criado do zero | ✅ fechadas por `20261217110000_reproducible_bootstrap_gaps.sql` (ver abaixo) |
| Migrations aplicadas no banco novo | ⏳ **pendente** — passo 2 |

**O que estava quebrado num banco novo (RISK-014).** As migrations de maio a outubro só criam
políticas "se a tabela existir", mas as tabelas centrais nascem em `20261014201000`. Um passe
único deixava de fora: políticas do bucket de logos, broadcast do Realtime (o canal privado da
colaboração não funcionaria), revogação de leitura de `tenants.stripe_*`, publicação de
`iot_alerts`/`iot_command_log`, 8 chaves estrangeiras e 5 índices. Rodar a cadeia **duas vezes
não resolve**: o 2º passe recria políticas antigas e permissivas do dump de setembro e as
migrations de endurecimento falham e são desfeitas. Por isso a migration de fechamento cria só o
estado final. Ela é idempotente (reaplicar não muda nada).

**App apontava para o banco antigo.** O navegador só lia `VITE_*`, mas a Vercel tem os nomes
`NEXT_PUBLIC_SUPABASE_*` da integração — o app usava a URL e a chave **embutidas** do projeto
antigo (RISK-008), e a CSP só liberava o host antigo. Corrigido: `envPrefix` lê
`NEXT_PUBLIC_SUPABASE_*` (só URL e chaves públicas), não há mais chave no código, projeto
esperado = `uphycxrpbzqhlhlcmlof`, CSP com o host novo. Build verificado: a chave pública entra
no bundle, `SUPABASE_SERVICE_ROLE_KEY` não.

## 2. Passos do dono (nesta ordem)

1. **Conectar o banco novo ao projeto da Vercel.** As variáveis `NEXT_PUBLIC_SUPABASE_*`,
   `SUPABASE_*` e `POSTGRES_*` que estão lá são de 15/10 (banco anterior). Vercel → projeto
   `eletricai` → Storage → conectar o banco `eletricai` (ou, no Supabase, Integrations → Vercel).
   Confira que a data das variáveis mudou. Se a URL continuar errada, o app mostra um erro claro
   dizendo qual projeto encontrou — não usa o banco errado em silêncio.
2. ✅ **Feito em 2026-12-17: 93 migrations aplicadas e verificadas.** Para migrations futuras: GitHub → Settings → Secrets → Actions → `SUPABASE_DB_URL` = string
   do **Session pooler** (Supabase → Connect → Session pooler; senha com caracteres especiais
   precisa estar codificada na URL). Enquanto o workflow não estiver na `main`, o botão "Run
   workflow" não aparece: a aplicação é pedida por commit em `supabase/migrate-request.txt`
   (`mode=apply` e `ref=uphycxrpbzqhlhlcmlof`) no branch de trabalho — só isso aciona o workflow.
   Depois de juntar na `main`, use Actions → "DB migrate (manual)" → `dry-run` → `apply`.
   O workflow roda o dry-run antes e no fim confere: nenhuma tabela sem RLS, nenhuma função
   privilegiada executável por anônimo, IDs do Stripe ilegíveis.
3. **Supabase Auth** (Authentication → URL Configuration): Site URL e Redirect URLs com o domínio
   de produção; Providers → Google com o client do Google Cloud (adicione o callback do projeto
   novo no Google); "Confirm email" ligado; Bot and Abuse Protection → Turnstile com a **chave
   secreta**; Password → mínimo 8 e proteção contra senha vazada (RISK-026).
4. **Plano pago.** Supabase Pro (o grátis pausa após 1 semana parada e não tem backup diário) e
   Vercel Pro (o Hobby não permite uso comercial).
5. **Variáveis na Vercel** (Production), depois um novo deploy:
   - `VITE_TURNSTILE_SITE_KEY` — **junto** com o passo 3 (uma sem a outra quebra o login ou não protege);
   - `SENTRY_DSN` e `VITE_SENTRY_DSN`;
   - `VITE_STRIPE_PRICE_*_MONTHLY`/`_YEARLY`, `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`
     (webhook enviando `customer.subscription.created/updated/deleted`), `CRON_SECRET`;
   - `VITE_LEGAL_*` (razão social, CNPJ, endereço, contato) e `VITE_SALES_EMAIL`.
6. **Backup** (RISK-018). O workflow diário `db-backup.yml` já existe; agora instala o cliente
   Postgres 17 (o 16 recusava o servidor novo). Segredos: `BACKUP_DATABASE_URL` (Session pooler),
   `BACKUP_S3_BUCKET`, `BACKUP_S3_ENDPOINT_URL` (ex.: Cloudflare R2), `BACKUP_AWS_ACCESS_KEY_ID`,
   `BACKUP_AWS_SECRET_ACCESS_KEY`, e `TEST_RESTORE_DATABASE_URL` apontando para um banco
   **descartável Postgres 17** (nunca o de produção). Rode uma vez à mão e guarde o log: é a
   evidência do teste de restauração. Meta inicial: RPO 24 h (backup diário) e RTO 4 h.
7. **Primeiro acesso:** criar sua conta no app, conferir que a empresa foi criada e, no SQL Editor,
   cadastrar-se como admin da plataforma (`insert into public.platform_admins (user_id)
   select id from auth.users where email = '<seu e-mail>';` — `is_platform_admin()` confere
   apenas a presença do usuário nessa tabela; não há trigger nem e-mail fixo no código).

## 3. Comercial — 40 prospects e 10 conversas

Planilha: `docs/comercial/prospects-modelo.csv`. Roteiros: `docs/comercial/roteiros.md`.
Meta da semana: 40 linhas preenchidas, 10 conversas marcadas, nenhuma venda forçada — o objetivo é
ouvir como fazem prontuário NR-10 e diagrama unifilar hoje.
