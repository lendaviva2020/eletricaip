# Roteiro de pagamento em sandbox (P0-4)

O fluxo de pagamento tem duas camadas de teste:

1. **Automática, sem chaves.** Roda já, no CI e localmente, com `bun run test:billing-e2e`.
2. **Manual, em sandbox.** Fica para quando houver o domínio real e as contas de teste do Stripe e do Mercado Pago (roteiro abaixo).

Nenhum valor de chave, token ou segredo entra neste documento, no repositório ou no chat. Só nomes de variáveis.

## 1. Teste automático (já existe)

Rode `scripts/billing/run-billing-e2e.sh` (ou `bun run test:billing-e2e`). O script:

- sobe um Postgres descartável com as 93 migrations e o PostgREST 12.2.3, o mesmo servidor REST do Supabase;
- manda webhooks assinados com segredos de teste gerados na hora;
- passa esses webhooks pelos handlers de produção (`processStripeWebhookRequest`, `processMpWebhookRequest` e `processExpireSubscriptionsRequest`).

O ledger de webhooks é o do banco (`begin_webhook_event_atomic`), como em produção. Só a API de pagamentos do Mercado Pago é simulada, porque é a única parte que exige chave real. No CI, o job `billing-e2e` precisa passar para o deploy rodar.

Cenários cobertos:

| Provedor | Cenário | Esperado |
| --- | --- | --- |
| Stripe | Assinatura do webhook errada ou com mais de 5 min | 400; nada muda |
| Stripe | `checkout.session.completed` com `metadata.plan=premium` | Guarda o cliente; plano **não** muda |
| Stripe | `customer.subscription.created` ativa com o preço do Pro | Plano Pro em menos de 2 min (A7), mesmo com `metadata.plan=premium` |
| Stripe | Mesmo evento repetido | 200 sem reprocessar (estado e `updated_at` iguais) |
| Stripe | Preço desconhecido / troca de preço | Mantém o plano / troca pelo preço |
| Stripe | `past_due`, depois `deleted` | Grátis; volta ao plano quando reativa; cancelado no fim |
| Stripe | `invoice.paid` duas vezes | Uma linha em `invoices` |
| Mercado Pago | `x-signature` errada | 401; nada muda |
| Mercado Pago | Aprovado pelo preço cheio | Plano em menos de 2 min (A7), fatura paga, vencimento em cerca de 1 mês (`mp_<id>`) |
| Mercado Pago | Preço de lançamento (−30 %) | Aceito |
| Mercado Pago | Valor abaixo do preço | Plano **não** liberado; sem assinatura |
| Mercado Pago | Mesma notificação repetida | Sem reprocessar |
| Mercado Pago | Estorno; depois volta para `pending` | Grátis; a transição inválida é recusada (409) |
| Cron | Sem segredo / segredo errado | 503 / 401 |
| Cron | Venceu há 5 dias × há 1 dia | **Defeito BILL-01** (abaixo) |

### Defeito BILL-01 (pendente de migration, depois do P0-1)

As colunas `subscriptions.current_period_start` e `current_period_end` são `text` no banco. Isso foi confirmado em produção em 18/12/2026.

A função `expire_overdue_subscriptions()` compara essas colunas com `timestamptz`, e o Postgres recusa com o erro "operator does not exist: text < timestamp with time zone". Resultado: o cron diário responde 500 e **nenhum plano pago pelo Mercado Pago vence**. O Stripe não depende disso, porque o vencimento lá vem pelo próprio webhook.

- **Correção sugerida:** uma migration com `ALTER COLUMN … TYPE timestamptz USING NULLIF(col, '')::timestamptz` nas duas colunas.
- **Antes de aplicar:** conferir se não há valores que não convertem. Isso exige o backup com restore drill (P0-1).
- **No teste:** o caso está como `it.fails`. Ele fica vermelho quando a correção entrar; aí troque `it.fails` por `it`.

## 2. Roteiro manual (quando houver domínio e chaves)

Pré-requisito: domínio de produção (ou um de preview fixo) apontando para a Vercel, com HTTPS.

### 2.1 Stripe (modo de teste)

1. No painel do Stripe, **em modo de teste**, crie os produtos e os preços mensais e anuais de cada plano (Autônomo, Pro Empresa e Premium), com os valores de `src/lib/plans.ts`.
2. Na Vercel, cadastre as variáveis abaixo (ambiente Preview, ou Production se for a conta de teste) e faça um novo deploy:
   - `STRIPE_SECRET_KEY` (chave secreta de teste);
   - os seis `VITE_STRIPE_PRICE_{BASIC,PRO,PREMIUM}_{MONTHLY,YEARLY}`;
   - `STRIPE_LAUNCH_COUPON_ID` (opcional).
3. Crie o webhook em **Developers → Webhooks**:
   - URL: `https://<domínio>/api/public/stripe/webhook`;
   - eventos: `checkout.session.completed`, `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`, `invoice.paid` e `invoice.payment_failed`.

   Copie o segredo de assinatura para `STRIPE_WEBHOOK_SECRET` na Vercel e faça novo deploy.
4. Entre com uma conta de teste (dono da empresa). Em **Configurações → Faturamento**, assine o Pro mensal com o cartão de teste `4242 4242 4242 4242`.
5. Confira:
   - o plano muda em até 2 minutos (A7);
   - em **Developers → Webhooks → tentativas**, todas respondem 200.
6. No painel do Stripe, reenvie (**Resend**) o evento `customer.subscription.created` e confira que nada muda.
7. Cancele a assinatura no painel e confira a volta ao plano grátis.

### 2.2 Mercado Pago (sandbox)

1. Em **Suas integrações**, crie a aplicação e use as **credenciais de teste**: `MP_ACCESS_TOKEN` na Vercel.
2. Em **Webhooks**:
   - URL: `https://<domínio>/api/public/mp/webhook`;
   - evento: **Pagamentos**.

   Copie a assinatura secreta para `MP_WEBHOOK_SECRET` na Vercel e faça novo deploy.
3. Crie um usuário comprador de teste. Assine o Pro mensal em **Faturamento** e pague no checkout de sandbox com um cartão de teste aprovado.
4. Confira:
   - o plano muda em até 2 minutos (A7);
   - `subscriptions` ganha a linha `mp_<id do pagamento>` com o vencimento.
5. No painel, simule de novo a notificação do mesmo pagamento e confira que nada muda.
6. Faça um estorno total no painel e confira a volta ao plano grátis.

### 2.3 Cron de vencimento

1. Cadastre `CRON_SECRET` na Vercel. O agendamento está em `vercel.json`.
2. **Só depois da correção do BILL-01:** num banco de teste, ponha `current_period_end` de uma assinatura `mp_…` 5 dias no passado e chame a rota `/api/public/cron/expire-subscriptions` com `Authorization: Bearer <CRON_SECRET>`. O plano deve ir para o grátis.

### 2.4 Registro

Anote data, conta de teste usada (sem dados pessoais), resultado de cada passo e tempo até o plano mudar. A aceitação do P0-4 é:

- critério A7 nos dois provedores;
- evento repetido sem efeito;
- valor abaixo do preço sem liberação.
