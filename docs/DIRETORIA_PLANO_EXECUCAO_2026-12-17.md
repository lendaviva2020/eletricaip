# ElétricAi — Reunião de diretoria e plano de execução

**Missão 03 · 17/12/2026 · Decisões D1–D10 aprovadas pelo fundador em 17/12/2026.** Nada aqui foi implementado.

**Fontes usadas:**
- (1) a auditoria técnica de 17/12/2026 e as rodadas 1 a 40 do `AGENTS.md`;
- (2) a análise comercial e de produto em `docs/ESTRATEGIA_PRODUTO_2026-12-17.md`;
- (3) o estado vivo de produção, conferido hoje:
  - Supabase `uphycxrpbzqhlhlcmlof` ativo, Postgres 17, 93 migrations;
  - deploy da Vercel em `eletricai.vercel.app`;
  - CI do branch verde em `fe88b87`.

> **Dado ausente: entrevistas com profissionais.** Não há respostas de entrevistas no repositório nem na conversa. O arquivo `docs/comercial/prospects-modelo.csv` só tem a linha de exemplo. Por isso, **toda afirmação sobre dor, preço e disposição a pagar abaixo é hipótese**. As decisões comerciais deste documento estão condicionadas às entrevistas da semana 1 (decisão 8).

---

## 1. Diagnóstico

| Dimensão | Situação real hoje | Evidência |
|---|---|---|
| Produto | Amplo e tecnicamente denso. São 10 módulos e 231 arquivos com 1 973 testes. O núcleo de engenharia elétrica (unifilar com cálculo de rede) está maduro. SCADA, Edge e IoT usam drivers **simulados**. | AGENTS.md §2, rodadas 21–35; auditoria |
| Infraestrutura | Banco novo ligado, com 93 migrations, RLS em 117 tabelas e 0 funções SECURITY DEFINER expostas a anon. Produção publicada. **O plano Supabase/Vercel (gratuito ou pago) não foi verificado.** O plano Hobby da Vercel proíbe uso comercial. | Rodada 39–40; `get_project` de hoje |
| Continuidade | **Não existe backup verificado.** O workflow diário falha por falta de segredos, e nunca houve um restore drill. | Rodada 40; RISK-018 |
| Qualidade | O CI estava vermelho na `main` de 17/11 até hoje. No branch está verde e ainda não chegou à `main`. Push na `main` publica direto, mesmo com CI vermelho. | Rodada 40 |
| Segurança | A Fase 0 e a Fase 1 da auditoria (parte do app) foram fechadas. Continuam abertos: sessão em `localStorage` (RISK-004), testes de RLS contra banco real (G-3) e pagamento ponta a ponta nunca testado (G-4). | AGENTS.md §10 |
| Receita | **Zero.** Nenhum cliente, nenhum piloto, nenhuma entrevista registrada. | `prospects-modelo.csv` |
| Equipe | Fundador sozinho, desenvolvendo com IA. Suporte, vendas e engenharia competem pelas mesmas horas. | Estratégia, barreiras de entrada |

**Síntese:** a ElétricAi tem **um produto técnico acima da média para o estágio e nenhuma validação de mercado**. O risco deixou de ser técnico e passou a ser comercial e operacional.

---

## 2. Decisões para aprovação

Cada decisão tem um campo para o fundador marcar.

### D1 — Situação real da empresa
**Pré-receita, com um produto técnico construído antes da validação.** O ativo existe. O que falta é prova de que alguém paga por ele, e isso se resolve conversando com clientes, não escrevendo código.
☑ Aprovado (17/12/2026)

### D2 — Principal ativo tecnológico
**O motor determinístico de engenharia elétrica sobre o grafo canônico do unifilar.** Ele reúne:
- curto-circuito máximo e mínimo por ponto (IEC 60909);
- dimensionamento de cabos (NBR 5410);
- seletividade, DPS e seccionamento automático (TN/TT/IT);
- folhas com carimbo NBR 10582;
- revisão selada por hash e trilha de auditoria encadeada.

Todos esses módulos são puros, testados e aplicam a regra "nunca inventar dado".

Ficam em segundo plano: os geradores Ladder e FB Studio derivados do unifilar e o Runtime.
☑ Aprovado (17/12/2026)

### D3 — Maior risco
**Construir mais antes de vender.** O sinal objetivo é este: há 40 rodadas de desenvolvimento e 0 conversas com clientes.

Os riscos seguintes, em ordem:
1. **Perda de dados de cliente sem backup testado** (RISK-018).
2. **Responsabilidade técnica:** um cálculo errado acaba numa ART assinada. Os cálculos não foram conferidos por um engenheiro externo.
3. **Deploy sem portão:** push na `main` vai para produção.
4. **Concentração no fundador.**
☑ Aprovado (17/12/2026)

### D4 — Módulo prioritário
**Unifilar + Cálculos NBR 5410/IEC 60909 + Folhas/PDF + Revisão selada.** Na matriz da Missão 02, foi o único módulo com nota ≥ 8 (8,3).
☑ Aprovado (17/12/2026)

### D5 — Primeiro produto comercializado
**"ElétricAi Unifilar NR-10"**: unifilares de quadros de baixa tensão com o curto por barra, cabos e proteções conferidos, pranchas com carimbo, memorial e revisão selada, para o prontuário da NR-10 (itens 10.2.3 a 10.2.7).
- **Público:** escritórios de engenharia elétrica com 1 a 10 pessoas e engenheiros autônomos com CREA.
- **Preço:** hipótese, a validar nas entrevistas.
  - Profissional R$ 149/mês ou R$ 1.490/ano.
  - Fundadores com 30 % de desconto por 12 meses no plano anual.
  - **O preço no código não muda antes das entrevistas.**

☑ Aprovado (17/12/2026)

### D6 — Funcionalidades congeladas
"Congelado" quer dizer: **sem desenvolvimento novo e escondido do plano vendido**. O código permanece e os testes continuam rodando. Só sai do congelamento se pelo menos 2 pilotos pedirem.

| Congelado | Motivo |
|---|---|
| SCADA/HMI, CCM, Editor HMI de processo | Drivers simulados; não é a dor do público inicial |
| ElétricAi Runtime e escrita em campo | Maior risco jurídico; continua desligado por padrão (D-2, regra 21) |
| IoT, telemetria, bancada Arduino | Fora do público |
| Ladder, FB Electric Studio, Studio IEC, CLP | Concorrem com ferramentas gratuitas dos fabricantes; não fazem download em CLP real |
| Arquiteto de IA como produto | Risco técnico; a IA fica só como assistente dentro do unifilar |
| Arco elétrico como entregável | Modelo IEEE 1584-**2002** (a edição vigente é 2018). Fica rotulado como indicativo ou escondido |
| `/documents`, OCR, importação de DWG, inglês | Ninguém pediu |
| Novas migrations | Só depois do backup verde e do restore drill (adendo de 17/12) |

☑ Aprovado (17/12/2026)

### D7 — Problemas que impedem o lançamento
São os itens P0 do backlog (§4). Em resumo:
1. Não há backup verificado.
2. O plano comercial de Vercel e Supabase não foi confirmado.
3. A `main` não tem os commits do CI verde, e não há portão de deploy.
4. O pagamento nunca foi testado de ponta a ponta.
5. Não há testes de RLS contra banco real.
6. Os cálculos não foram validados por engenheiro externo.
7. O PDF não traz o Ik por barra, que o prontuário exige.
8. Faltam dados legais, SMTP próprio (o envio padrão só manda 2 e-mails/hora) e Sentry.

☑ Aprovado (17/12/2026)

### D8 — Estratégia para o primeiro cliente pagante
**Entrevista → demonstração → piloto gratuito com prontuário real → proposta de fundador no dia 21.**
- **Contatos:** 40 nomes na semana 1 (rede pessoal, LinkedIn, Google Maps, indicações).
- **Entrevistas:** 25 em 30 dias, com o roteiro de `docs/comercial/roteiros.md`.
- **Pilotos:** no máximo 5 ao mesmo tempo. A condição é trazer um prontuário real e dar 15 min de retorno por semana.
- **Critério de sucesso do piloto:** entregar 1 prontuário ao cliente final usando o PDF da ElétricAi.
- **Conversão:** plano anual de fundador por Pix ou boleto.
- **Sem anúncio pago.**

☑ Aprovado (17/12/2026)

### D9 — Rotina diária do fundador
| Bloco | Tempo | O quê |
|---|---|---|
| Manhã — clientes | 90 min | 5 contatos novos, follow-ups e 1 conversa ou demonstração. Registrar tudo no CSV de prospects |
| Meio do dia — produto | 2–3 h | **Um** item do backlog por vez, numa mudança pequena e revisável, em branch |
| Tarde — pilotos | 30–60 min | Responder pilotos (prazo de 1 dia útil) e anotar pedidos na planilha de feedback |
| Fim do dia — controle | 15 min | Conferir Sentry e erros da Vercel, atualizar os indicadores (§6) e escolher o item de amanhã |
| Sexta | 1 h | Revisão semanal dos indicadores e conteúdo (1 vídeo curto no LinkedIn) |

**Regra:** enquanto houver menos de 3 pilotos ativos, o bloco de clientes não é cortado para programar.
☑ Aprovado (17/12/2026)

### D10 — Prioridades dos próximos 30 dias
1. Conversar com clientes (25 entrevistas).
2. Proteger dados e deploy (backup, restore e portão na `main`).
3. Poder cobrar (planos comerciais e pagamento testado).
4. Provar o cálculo (3 casos validados por engenheiro externo).
5. Fechar o documento entregue (Ik no PDF).
6. Enxugar a navegação.
7. Rodar 3 pilotos.
8. Primeiro pagamento.

☑ Aprovado (17/12/2026)

---

## 3. Produto inicial — escopo

**Dentro do produto:**
- Cadastro, empresa e equipe.
- Unifilar com várias folhas e carimbo.
- Dados da rede.
- Tabela de cabos.
- Cálculo de rede, curvas e seletividade.
- Diagnóstico com pendências.
- Revisão selada.
- PDF das folhas, memorial e BOM.
- Assistente de IA no unifilar.
- Faturamento.

**Fora do produto:** tudo o que está em D6.

**Critérios de aceitação do MVP:** os mesmos da Missão 02, de A1 a A8.
- **A1:** um usuário novo chega ao PDF em ≤ 60 min.
- **A2:** o curto calculado fica a ≤ 5 % do cálculo manual em 3 casos.
- **A3:** o PDF traz o Ik por barra.
- **A4:** uma revisão adulterada é detectada.
- **A5:** nenhum valor exibido foi presumido.
- **A6:** uma empresa não lê os dados de outra.
- **A7:** o plano é ativado em ≤ 2 min após o pagamento.
- **A8:** nenhum dado se perde ao recarregar, com duas abas abertas ou sem rede.

---

## 4. Backlog priorizado

Esforço em horas do fundador com Claude Code. **P = pequeno (≤ 4 h), M = médio (4–10 h), G = grande (> 10 h).**

### P0 — Bloqueadores críticos

**P0-1 · Backup e restore drill**
- **Problema:** não existe cópia de segurança verificada. O workflow diário falha por falta de segredos (RISK-018).
- **Solução:** criar os segredos `BACKUP_DATABASE_URL` (Session pooler), os de S3 e `TEST_RESTORE_DATABASE_URL` (Postgres 17 descartável). Rodar o workflow manualmente e registrar o resultado.
- **Arquivos:** `.github/workflows/db-backup.yml`.
- **Dependências:** bucket S3 compatível e banco descartável (ação do fundador).
- **Aceitação:** uma execução verde com dump e restore. A contagem de tabelas e policies no banco restaurado é igual à de produção (117/209).
- **Testes:** o próprio workflow e uma consulta de verificação no banco restaurado.
- **Riscos:** usar como restore um banco que não seja descartável. Por isso o workflow trava pelo nome.
- **Esforço:** P (2–3 h).

**P0-2 · Planos comerciais de infraestrutura**
- **Problema:** o plano Hobby da Vercel é para uso não comercial. O plano gratuito do Supabase pausa e não oferece backups pontuais. O plano atual de cada um não foi verificado.
- **Solução:** confirmar no painel e, se necessário, migrar para Vercel Pro e Supabase Pro.
- **Arquivos:** nenhum.
- **Dependências:** cartão de crédito.
- **Aceitação:** os dois painéis mostram plano pago.
- **Testes:** nenhum.
- **Riscos:** custo fixo de cerca de US$ 45–50/mês.
- **Esforço:** P (1 h).

**P0-3 · `main` verde e portão de deploy**
- **Problema:** a `main` não tem as correções do CI, e o push publica em produção sem passar pelo CI.
- **Solução:**
  1. Abrir um PR do branch para a `main` e fazer o merge com aprovação do fundador.
  2. Na Vercel, ativar o "Ignored Build Step" ou exigir checks; ou desligar o deploy automático e publicar pelo job `deploy-vercel` só depois de `quality` e e2e passarem.
  3. Proteger a `main` no GitHub, exigindo checks e PR.
- **Arquivos:** `.github/workflows/ci.yml`, configuração do projeto Vercel e regras de branch do GitHub.
- **Dependências:** nenhuma.
- **Aceitação:** um push direto na `main` é recusado. Um PR com CI vermelho não publica.
- **Testes:** um PR de teste com falha proposital, que não chega a ser publicado.
- **Riscos:** bloquear uma correção urgente. A mitigação é uma regra de exceção documentada.
- **Esforço:** P (2–3 h).

**P0-4 · Pagamento ponta a ponta em sandbox (G-4)**
- **Problema:** o fluxo checkout → webhook → plano → vencimento nunca foi exercitado.
- **Solução:** configurar os preços do Stripe em modo de teste e os webhooks (`customer.subscription.*`), além do sandbox do Mercado Pago. Escrever um E2E e um roteiro manual.
- **Arquivos:** `src/lib/billing.functions.ts`, `src/lib/billing/stripe-plan.ts`, `src/lib/billing/mp-plan-payment.ts`, `src/routes/api/public/{stripe,mp}.webhook.ts`, rota do cron de vencimento.
- **Dependências:** P0-2, contas Stripe e Mercado Pago, `VITE_STRIPE_PRICE_*`.
- **Aceitação:** critério A7 nos dois provedores. Evento repetido não muda o estado de novo. Pagamento abaixo do preço não libera o plano.
- **Testes:** E2E em sandbox e testes unitários já existentes (`stripe-plan-from-price`).
- **Riscos:** webhook mal configurado no painel.
- **Esforço:** M–G (10 h).
- **Estado (18/12/2026):**
  - **Parte automática feita no branch.** O teste `scripts/billing/run-billing-e2e.sh` (job de CI `billing-e2e`, de que o deploy depende) leva webhooks assinados com segredos de teste até os handlers de produção, que gravam via PostgREST num Postgres com todas as migrations. São 15 cenários verdes nos dois provedores: A7, evento repetido sem efeito, valor abaixo do preço sem liberação, assinatura inválida, estorno e cancelamento.
  - **Parte manual em sandbox:** aguarda o domínio real e as chaves de teste (`docs/PAGAMENTO_ROTEIRO_SANDBOX.md`).
  - **Achado BILL-01:** as colunas `subscriptions.current_period_*` são `text` em produção. Por isso o cron de vencimento falha sempre, e plano pago pelo Mercado Pago nunca vence. A correção exige migration, portanto fica para depois de P0-1.

**P0-5 · Testes de RLS contra Postgres real (G-3)**
- **Problema:** o isolamento entre empresas só foi verificado à mão.
- **Solução:** uma suíte que sobe Postgres local com a cadeia de migrations e testa "empresa A não lê nem altera B". Cobre as tabelas `projects`, `diagrams`, `project_versions`, `tenant_memberships`, `subscriptions`, `audit_logs`, `tenants` e `invites`.
- **Arquivos:** novo diretório de testes, `supabase/migrations/*` (somente leitura) e CI.
- **Dependências:** P0-3 (CI na `main`).
- **Aceitação:** suíte verde na CI, com um caso negativo por tabela.
- **Testes:** é ela própria.
- **Riscos:** encontrar uma policy furada, o que é bom achar agora. Corrigir exige migration, portanto só depois de P0-1.
- **Esforço:** G (12 h).
- **Estado (18/12/2026):** feito no branch. Os scripts são `scripts/rls/run-rls-tests.sh` e `supabase/tests/rls/`; o job de CI é `rls-postgres` e o deploy depende dele. Resultado: 48 verificações ok e 0 furos entre empresas. Foi achado o defeito **RLS-01**: as policies de INSERT, UPDATE e DELETE de `tenant_memberships` consultam a própria tabela, e o Postgres recusa com 42P17 (recursão infinita). O efeito é fail-closed (ninguém invade), mas "Remover membro" e "Alterar papel" falham para todos. O defeito foi confirmado nas policies de produção. A correção exige migration, portanto fica para depois de P0-1. Os 2 casos aparecem como PENDENTE e passam a "ok" sozinhos quando a correção entrar.

**P0-6 · Validação externa dos cálculos**
- **Problema:** responsabilidade técnica. Os cálculos nunca foram conferidos por um engenheiro independente.
- **Solução:** 3 casos de referência (QGBT simples, CCM com motores, TT com DR), calculados à mão por um engenheiro externo e comparados com o `analyzeNetwork`.
- **Arquivos:** `src/lib/diagram/connection/network-calculation.ts`, `cable-sizing.ts`, `trip-curves.ts`; novos testes de referência.
- **Dependências:** encontrar o engenheiro (rede pessoal ou piloto).
- **Aceitação:** critério A2 (≤ 5 %), com os casos versionados como teste.
- **Testes:** os casos de referência como testes unitários.
- **Riscos:** encontrar divergência, que precisa ser corrigida antes de vender.
- **Esforço:** M (6 h do fundador, mais o tempo do engenheiro externo).
- **Estado (18/12/2026):** parte interna feita.
  - Os 3 casos foram calculados à mão e versionados como teste (`src/__tests__/calc-reference-cases.test.ts`). O app fica dentro de 5 % em todos os pontos.
  - O memorial para o engenheiro externo está em `docs/VALIDACAO_CALCULOS_P0-6.md`.
  - A validação achou e corrigiu 3 divergências: ρ do cobre a 20 °C usado como se fosse de 70 °C (queda ~14 % menor), queda monofásica com fator √3 (~13 % menor) e Ik1 mín. exibido no esquema TT.
  - Falta: a conferência e a assinatura do engenheiro independente.

**P0-7 · Configuração mínima de produção**
- **Problema:**
  - não há Sentry;
  - o envio padrão de e-mail do Supabase manda só 2 por hora, o que trava o cadastro;
  - os dados legais e o canal de vendas não estão preenchidos;
  - o CAPTCHA está desligado.
- **Solução:**
  - configurar `SENTRY_DSN`/`VITE_SENTRY_DSN`;
  - configurar SMTP próprio no Supabase Auth;
  - preencher `VITE_LEGAL_*` e `VITE_SALES_EMAIL`;
  - ligar o Turnstile nos dois lados (chave pública na Vercel e chave secreta no painel do Supabase).
- **Arquivos:** nenhum (só variáveis e painéis).
- **Dependências:** domínio de e-mail.
- **Aceitação:**
  - um erro de teste aparece no Sentry;
  - 5 cadastros seguidos recebem o e-mail;
  - o rodapé mostra a razão social;
  - o login funciona com o CAPTCHA ligado.
- **Testes:** roteiro manual em produção.
- **Riscos:** o CAPTCHA ligado só de um lado quebra o login. Por isso os dois lados são configurados juntos.
- **Esforço:** P–M (4 h).

### P1 — Essenciais para o MVP comercial

**P1-1 · Ik por barra no PDF das folhas**
- **Problema:** o curto aparece só no canvas. O `export-pages-pdf.ts` não usa o cálculo de rede.
- **Solução:** adicionar uma etiqueta por barramento com Ik3 máx., Ik1 mín. e queda total ao SVG de exportação. Ela vem do `analyzeNetwork`; um ponto indeterminado mostra "—".
- **Arquivos:** `src/lib/diagram/export-pages-pdf.ts`, `src/lib/diagram/render/network-overlay.ts`, exportação SVG.
- **Dependências:** P0-6, para não imprimir um número não validado.
- **Aceitação:** critério A3. Um ponto sem dados não mostra valor.
- **Testes:** teste de exportação (o SVG contém a etiqueta) e teste-guarda de dado real.
- **Riscos:** poluir a prancha. A mitigação é uma opção "mostrar curto nas folhas".
- **Esforço:** M (8 h).

**P1-2 · Navegação enxuta do plano NR-10**
- **Problema:** 10 módulos confundem o comprador e geram suporte.
- **Solução:** uma chave por plano ou configuração que esconde do menu e das abas os módulos de D6. As rotas continuam existindo.
- **Arquivos:** `src/routes/__root.tsx`, sidebar, `src/components/mode-tabs*`, `src/lib/plans.ts`.
- **Dependências:** nenhuma.
- **Aceitação:** o plano vendido mostra só Projetos, Unifilar/Multifilar, Cálculos, Revisões, Exportação e BOM. O admin da plataforma vê tudo.
- **Testes:** teste de componente da navegação por plano; e2e das rotas ocultas.
- **Riscos:** esconder algo que um piloto usa.
- **Esforço:** M (6 h).

**P1-3 · Onboarding "Novo prontuário/quadro" e projeto de exemplo**
- **Problema:** um usuário novo cai num canvas vazio.
- **Solução:** um assistente que cria o projeto com folha A3, carimbo pré-preenchido com a empresa e dados da rede pedidos no início, mais um exemplo realista rotulado.
- **Arquivos:** `src/routes/onboarding.tsx`, `src/lib/diagram/pages.ts`, `projects.functions.ts`.
- **Dependências:** P1-2.
- **Aceitação:** critério A1 medido com 2 pilotos.
- **Testes:** teste do assistente; e2e da criação.
- **Riscos:** o exemplo parecer uma demonstração vazia.
- **Esforço:** M (8 h).

**P1-4 · Landing da oferta e `/calculations` pública**
- **Problema:** a landing vende o produto inteiro, e a calculadora (que seria a isca) exige login.
- **Solução:** focar a landing na NR-10 e liberar `/calculations` sem login (o cálculo é 100 % no navegador).
- **Arquivos:** `src/routes/index.tsx`, `src/components/landing/*`, `PUBLIC_PATHS` em `src/routes/__root.tsx`.
- **Dependências:** P0-7 (canal de vendas).
- **Aceitação:** a página está no ar, a calculadora funciona deslogada e nenhuma chamada de servidor exige sessão.
- **Testes:** teste de rota pública; e2e deslogado.
- **Riscos:** uma rota pública que toque o servidor. A calculadora não toca.
- **Esforço:** M (6 h).

**P1-5 · Planos de fundador e planilha de feedback**
- **Problema:** os preços atuais foram desenhados para o produto inteiro.
- **Solução:** na fase de pilotos, cobrar manualmente (link de pagamento e `changePlanManual` auditado). Mudar `plan_limits` só depois das entrevistas.
- **Arquivos:** nenhum agora.
- **Dependências:** entrevistas e P0-4.
- **Aceitação:** o primeiro pagamento é confirmado pelo webhook ou registrado no audit log.
- **Testes:** os de P0-4.
- **Riscos:** cobrança manual fora do sistema. Registrar sempre no audit log.
- **Esforço:** P.
- **Estado (18/12/2026):** feito no branch. O administrador da plataforma registra, em Configurações → Faturamento, o pagamento recebido fora do app e libera o plano de **qualquer** empresa (o `changePlanManual` só mudava a própria empresa e não guardava o pagamento). Ficam gravados o log de auditoria (`founder_manual_payment`, com valor, forma, referência, meses e empresa) e o período em `subscriptions`. Planilha de feedback: `docs/comercial/feedback-pilotos-modelo.csv`. `plan_limits` não mudou. O vencimento automático do plano depende da correção BILL-01 (migration, depois de P0-1).

### P2 — Melhorias importantes (após 3 pilotos)

| Item | Problema → solução | Arquivos | Aceitação | Esforço |
|---|---|---|---|---|
| P2-1 Sessão em cookie httpOnly (RISK-004/022) | Token em `localStorage` → SSR do Supabase com cookie, mais o guarda `beforeLoad` | `integrations/supabase/*`, `__root.tsx`, rotas de auth | Um XSS sintético não lê o token; login, OAuth e refresh funcionam | G (16 h) |
| P2-2 E2E completo na CI | Hoje roda só 1 spec → fluxo cadastro → projeto → PDF → revisão | `tests/e2e/*`, `ci.yml` | Spec verde em todo PR | M (8 h) |
| P2-3 Proteção de senhas vazadas e MFA aal2 no RLS | Configuração do painel e policy restritiva | Painel Supabase; migration (após P0-1) | Senha vazada recusada; PostgREST sem aal2 negado | M |
| P2-4 Alertas de Sentry e de custo de IA | DSN sem regra = ninguém avisado → regras de alerta | Painel Sentry | Erro sintético gera notificação | P |
| P2-5 Arco elétrico IEEE 1584-2018 | Só se pilotos pedirem | `electrical-sim.ts`, `arc-flash.ts` | Conferido com caso da norma | G |
| P2-6 Fusão das regras RLS duplicadas | Desempenho, sem mudar quem vê o quê | Migration (após P0-1 e P0-5) | Suíte RLS continua verde | M |

### P3 — Futuras (sob demanda comprovada)
- Importação de DWG.
- Plano Equipe/Empresarial com SSO.
- Inglês.
- Documentação de painel para montadoras (o próximo segmento, se D5 falhar).
- Reabertura de SCADA, Runtime, Ladder e Studio.
- OCR e PDF em `/documents`.
- Modbus RTU, OPC UA e MQTT reais.

Cada item só entra no backlog com **pedido de pelo menos 2 clientes pagantes ou pilotos**.

---

## 5. Plano de 30 dias

| Semana | Clientes | Produto/infra | Saída da semana |
|---|---|---|---|
| 1 (18–24/12) | 40 nomes, 10 contatos, primeiras conversas | P0-1, P0-2, P0-3, P0-7 | Backup verde, `main` protegida, produção comercialmente legal |
| 2 (25–31/12) | 10 conversas; achar o engenheiro de P0-6 | P0-4, P0-5 (início), P1-2 | Pagamento testado em sandbox, navegação enxuta |
| 3 (01–07/01) | Demonstrações; piloto 1 | P0-5 (fim), P0-6, P1-1 | RLS provado, cálculo validado, Ik no PDF |
| 4 (08–16/01) | Pilotos 2 e 3; proposta de fundador | P1-3, P1-4 | 3 pilotos ativos; ≥ 1 proposta enviada |
| Dia 30 | — | — | **Revisão: seguir, ajustar ou mudar de segmento** |

Observação: as semanas 2 e 3 caem nas festas de fim de ano. É provável que a taxa de resposta caia. Se for preciso, a frente comercial se estende sem antecipar código congelado.

**Critérios do dia 30** (da Missão 02):
- **Seguir:** ≥ 15 conversas, 3 pilotos com prontuário real e ≥ 1 pagamento.
- **Ajustar a oferta:** muitas conversas, mas pilotos sem uso.
- **Mudar de segmento:** menos de 3 reconhecem a dor em 25 conversas.

---

## 6. Indicadores

| Indicador | Meta em 30 dias | Fonte |
|---|---|---|
| Contatos feitos / respostas | 40 / ≥ 12 | `prospects-modelo.csv` |
| Entrevistas realizadas | 25 (mínimo 15) | idem |
| Entrevistados que reconhecem a dor | ≥ 5 em cada 10 | coluna `dor_principal` |
| Pilotos ativos com prontuário real | 3 | planilha de pilotos |
| Revisões aprovadas por pilotos | ≥ 3 | `/settings/platform-metrics`, `project_versions` |
| PDFs exportados por pilotos | ≥ 3 | idem (eventos) |
| Tempo até o primeiro PDF (A1) | ≤ 60 min | medição acompanhada |
| Pagamentos / MRR | ≥ 1 / registrado | webhook, `subscription_audit_log` |
| Saúde | 0 erros 500 sem triagem; backup diário verde; CI verde na `main` | Sentry, Actions |
| Horas do fundador em clientes | ≥ 7,5 h/semana | registro próprio |

---

## 7. Riscos

| Risco | Prob. | Impacto | Mitigação | Responsável |
|---|---|---|---|---|
| Ninguém reconhece a dor (hipótese errada) | Média | Alto | 25 entrevistas antes de código novo; segmento alternativo definido | Fundador |
| Perda de dados sem backup | Baixa | Crítico | P0-1 antes de qualquer migration | Fundador |
| Cálculo errado em ART assinada | Média | Crítico | P0-6; termos com responsabilidade técnica; pendência em vez de valor presumido | Fundador + engenheiro externo |
| Deploy quebrado direto em produção | Média | Alto | P0-3 | Fundador |
| Vazamento entre empresas | Baixa | Crítico | P0-5; RLS já auditado no pentest de 19/11 | Fundador |
| Fundador dividido entre código e vendas | Alta | Alto | Rotina D9; congelamento D6; máximo de 5 pilotos | Fundador |
| Uso comercial em plano gratuito (Vercel Hobby) | Desconhecida | Médio | P0-2 | Fundador |
| Festas de fim de ano reduzem as respostas | Alta | Médio | Começar já e estender o prazo comercial, não o técnico | Fundador |
| Dependência de provedor de IA (modelo descontinuado) | Média | Baixo | O MVP não depende de IA; fallback Gemini já existe | Fundador |

---

## 8. Governança de desenvolvimento

1. **Mudanças pequenas e revisáveis.** Um item do backlog por branch (`claude/<tema>`) e um PR por item. O diff fica abaixo de cerca de 400 linhas, sem contar os testes. Refatoração não vem misturada com funcionalidade.
2. **Nenhuma funcionalidade falsa.** Nada é exibido como real sem fonte. Simulação sempre com rótulo. Dado ausente vira pendência (testes-guarda `real-data-integrity` e `scada-phase0-integrity`).
3. **TypeScript strict.** Proibido `any` e cast sem justificativa escrita. Toda fronteira (rota, server function, IA, webhook) é validada com Zod. Tipos do banco são regenerados após cada migration.
4. **Testes antes e depois.** Um teste que falha reproduz o problema, e só então vem a correção. Antes do PR rodam `bun run lint`, `typecheck`, `test` e `build`, mais o e2e quando o fluxo é tocado. Nunca se declara um teste aprovado sem executá-lo.
5. **Segurança obrigatória.**
   - Autorização no servidor e no RLS.
   - Nenhum segredo no bundle, nos logs ou nos commits.
   - Erros do banco passam pelo `dbError`.
   - A regra 21 vale sempre: nenhum comando sai para equipamento real.
   - Migrations só sob demanda, depois de backup verde, e nunca editando uma migration já aplicada.
6. **Revisão humana de engenharia.** Todo PR é revisado pelo fundador. Mudanças em cálculo elétrico, auth, billing, RLS ou migrations exigem checklist próprio e, para cálculo, um caso de referência.
7. **Documentação atualizada.** O `AGENTS.md` ganha uma nova rodada a cada entrega. `docs/PLANO_EXECUCAO.md` e este documento são atualizados a cada semana.
8. **Git organizado.** Commits atômicos com mensagem em português que explica o "porquê". Sem força nem rebase em branch compartilhado. A `main` só recebe PR com CI verde.
9. **Nenhum deploy sem aprovação.** Produção só depois de PR aprovado pelo fundador e CI verde (P0-3). Migrations só pelo workflow manual com o ambiente `production` e um revisor obrigatório.
10. **Definição de pronto:** os critérios de aceitação do item foram atendidos, os testes estão verdes, a documentação foi atualizada, o fundador aprovou e o resultado foi verificado em produção, ou em staging quando houver.

---

## 9. Próximas ações (ao aprovar)

**Fundador, sem depender de código:**
1. Marcar as decisões D1 a D10 acima.
2. Montar a lista de 40 prospects e enviar os 10 primeiros contatos (Mensagem A, em `docs/comercial/roteiros.md`).
3. Confirmar o plano da Vercel e do Supabase (P0-2).
4. Criar os segredos do backup e o banco descartável (P0-1).
5. Configurar o SMTP próprio e o Sentry (P0-7).
6. Procurar 1 engenheiro externo para os casos de referência (P0-6).

**Claude Code, após aprovação, uma tarefa por vez em branch:**
1. P0-3: preparar o PR para a `main` e o roteiro de proteção de branch e deploy.
2. P0-1: acompanhar a primeira execução do backup e verificar o restore.
3. P0-4 e P0-5: nessa ordem, cada um no seu PR.
