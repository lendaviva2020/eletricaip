# ElétricAi — Estratégia de produto e primeira receita

**Missão 02 · 17/12/2026.** As fontes principais são a auditoria técnica de 17/12/2026, as rodadas 1–38 do `AGENTS.md` e uma pesquisa de mercado feita na mesma data. Cada fonte externa aparece com link. Onde não há preço público, isso está escrito; nenhum preço foi estimado sem fonte.

---

## Recomendação (resumo)

**Vender primeiro o "ElétricAi Unifilar NR-10": unifilares de quadros de baixa tensão já com cálculos, prontos para o prontuário da NR-10.** O público é o escritório pequeno de engenharia elétrica e o engenheiro autônomo que vendem a indústrias o serviço de prontuário, adequação à NR-10 e *as built*.

Por que esta oferta e não outra:

1. **É obrigação legal com renovação.** A NR-10 exige "esquemas unifilares atualizados" (item 10.2.3). Acima de 75 kW de carga instalada, eles fazem parte do Prontuário de Instalações Elétricas, que precisa ser mantido atualizado (itens 10.2.4 e 10.2.6) por profissional habilitado (10.2.7) ([NR-10, texto MTE 2019](https://www.gov.br/trabalho-e-emprego/pt-br/acesso-a-informacao/participacao-social/conselhos-e-orgaos-colegiados/comissao-tripartite-partitaria-permanente/arquivos/normas-regulamentadoras/nr-10-atualizada-2019-1.pdf)). Material didático sobre o prontuário diz que o unifilar deve trazer o nível de curto-circuito presumido em cada barra ([IFSC](https://wiki.sj.ifsc.edu.br/images/5/56/NR10_Doc_Inst_Eletricas.pdf); [UFG](https://files.cercomp.ufg.br/weby/up/1012/o/DOCUMENTOS_E_REQUISITOS_PARA_ADEQUA%C3%87%C3%83O_%C3%80_NR_10.pdf)). Instalação que muda exige revisão, e isso sustenta a assinatura mensal.
2. **É o módulo mais maduro do produto.** Já existem: folhas com carimbo NBR 10582, curto máximo e mínimo por ponto (IEC 60909), dimensionamento NBR 5410, seletividade, DPS, seccionamento automático, PDF das folhas, memorial e revisão selada por hash (rodadas 21–25 e 34–35).
3. **Exige pouca IA e pouco hardware.** O núcleo é cálculo determinístico já testado. Não depende de equipamento real (regra 21), de driver industrial nem de custo variável de modelo.
4. **É fácil de demonstrar.** Em 20 minutos dá para desenhar um quadro com kits e ver o curto em cada barra.
5. **O preço público dos concorrentes é alto.** O EasyPower começa em US$ 1.165/ano ([Bentley](https://www.bentley.com/en/products/easypower/)). O Capital X Panel Designer começa em US$ 1.121,40/ano ([Siemens](https://www.siemens.com/en-us/products/capital/offerings/capital-x-panel-designer/pricing/)). EPLAN, SEE Electrical e ETAP não publicam preço.

**O que fica fora:** SCADA, Runtime, IoT e Arduino, Ladder e FB Studio, o Arquiteto de IA como produto e o arco elétrico como "estudo". Nenhum deles é apagado. Ficam escondidos no plano vendido até haver cliente pedindo.

**Antes de cobrar, 4 bloqueios:** banco desligado, Vercel Hobby (proíbe uso comercial), migrations pendentes e fluxo de pagamento nunca testado de ponta a ponta. Estão no plano de 30 dias, semana 1.

---

## Tarefa 1 — Qual produto vender

### Critérios e pesos

| Critério | Peso | O que mede |
|---|---|---|
| Maturidade | 20 % | O quanto já funciona, com testes (fonte: auditoria e rodadas do AGENTS.md) |
| Dor comercial / disposição a pagar | 25 % | Obrigação legal ou dinheiro do cliente em jogo; substitutos gratuitos derrubam a nota |
| Custo para finalizar | 15 % | 10 = pouco trabalho até ser vendável |
| Demonstrável | 10 % | Mostra valor em uma reunião de 20 min |
| Recorrência | 20 % | Motivo para pagar todo mês |
| Risco baixo | 10 % | 10 = baixo risco jurídico, de segurança ou de custo variável |

### Notas (0–10)

| # | Módulo | Matur. | Dor | Custo | Demo | Recorr. | Risco | **Ponderada** |
|---|---|---|---|---|---|---|---|---|
| 1 | **Unifilar + cálculos NBR 5410/IEC 60909 + folhas/carimbo + memorial + revisão selada** | 8 | 9 | 8 | 9 | 8 | 7 | **8,3** |
| 2 | Multifilar e documentação de painel (bornes, cabos, referência cruzada) | 6 | 7 | 5 | 8 | 6 | 7 | 6,4 |
| 3 | Catálogo da empresa + BOM + preços | 6 | 6 | 6 | 7 | 6 | 8 | 6,3 |
| 4 | Calculadoras isoladas (`/calculations`) | 9 | 4 | 9 | 8 | 2 | 8 | 6,2 |
| 5 | Ladder e FB Electric Studio gerados do unifilar | 7 | 5 | 7 | 8 | 4 | 6 | 5,9 |
| 6 | IA (Arquiteto, chat, assistente por editor) | 6 | 6 | 5 | 9 | 6 | 3 | 5,9 |
| 7 | ElétricAi Runtime (Modbus TCP real, WebVisu) | 6 | 6 | 3 | 6 | 7 | 2 | 5,4 |
| 8 | SCADA/HMI e CCM supervisório (simulados) | 6 | 5 | 3 | 9 | 5 | 5 | 5,3 |
| 9 | IoT, telemetria e bancada Arduino | 6 | 4 | 5 | 7 | 6 | 4 | 5,3 |
| 10 | Documentos/manuais (`/documents`) | 5 | 3 | 6 | 5 | 4 | 9 | 4,9 |

### Justificativas das notas que decidem

- **1 – Unifilar com cálculos.** Dor 9 porque é obrigação legal recorrente com responsável técnico. Hoje o profissional resolve isso em CAD genérico e planilha, ou paga ferramenta internacional. Risco 7, e não 9, porque os cálculos ainda não foram conferidos por engenheiro externo em casos de referência (a base normativa diz "ainda vale revisão por engenheiro", rodada 8). Isso está no plano.
- **4 – Calculadoras isoladas.** Muito prontas (9), mas existe substituto gratuito: o Ecodial da Schneider é gratuito com cadastro e calcula redes BT pela IEC 60364 ([Schneider](https://www.se.com/de/de/download/document/EcoSx_Power_Design_Ecodial_INT)). Por isso a recorrência é quase zero. Elas servem como **isca gratuita** (Tarefa 5), não como produto.
- **5 – Ladder e Studio.** Concorrem com as ferramentas gratuitas ou embarcadas dos fabricantes de CLP, e o app **não faz download em CLP real** (AGENTS.md §5.5). Quem programa CLP usa a ferramenta do fabricante.
- **6 – IA.** Impressiona na demonstração (9), mas o risco é alto (3): resposta errada em projeto elétrico vira responsabilidade técnica. O custo depende do provedor (o `deepseek-chat` aparece como descontinuado em agregadores de 2026; [DeepSeek docs](https://api-docs.deepseek.com/quick_start/pricing), [Future AGI](https://futureagi.com/models/deepseek/deepseek-chat/)). E o modelo de créditos só ganhou débito correto na rodada 38. A IA entra como **assistente** dentro da oferta 1, não como produto.
- **7 e 8 – Runtime e SCADA.** O SCADA usa drivers simulados (Modbus, OPC UA e MQTT sem socket, §2). O Runtime escreve em campo e foi desligado por padrão na Fase 0 (D-2). Vender controle de máquina sendo uma pessoa só, sem certificação, é o maior risco jurídico do portfólio.

---

## Tarefa 2 — MVP comercial: "ElétricAi Unifilar NR-10"

### Público-alvo
- **Primário:** escritórios de engenharia elétrica com 1 a 10 pessoas e engenheiros eletricistas autônomos (com CREA) que vendem a indústrias e comércios grandes: prontuário NR-10, adequação, *as built* e laudos.
- **Secundário, depois de 5 clientes:** equipes de manutenção elétrica de indústrias médias que mantêm o próprio prontuário.
- **Não é público agora:** montadoras de painéis (precisam de layout de painel e régua completa, terreno do EPLAN) e integradores de automação (precisam de CLP real).

### Problema resolvido
Manter unifilares **atualizados e com o curto por barra** exige redesenhar em CAD genérico, calcular em planilha ou em ferramenta separada e copiar resultados para o desenho à mão. Cada alteração na planta reabre tudo. O resultado é a defasagem entre prontuário e instalação, apontada como problema recorrente em estudo acadêmico ([USP](https://bdta.abcd.usp.br/directbitstream/fbb3ad54-89fb-4181-b85f-83150f6afbc5/Kelvin%20de%20Souza%20Coutinho....)).

### Proposta de valor
> "Desenhe o quadro uma vez. O ElétricAi calcula o curto em cada barra, confere cabos e proteções pela NBR 5410 e emite as pranchas com carimbo e o memorial, com revisão selada. Na próxima alteração, você revisa em minutos, não refaz."

### Funcionalidades obrigatórias (todas já existem, salvo as marcadas ⚠)
1. Cadastro, login, CAPTCHA, empresa e convites (equipe).
2. Projeto, unifilar com biblioteca IEC e kits de partida, **várias folhas** com moldura NBR 10068 e carimbo NBR 10582.
3. Dados da rede: S"k da concessionária, trafo (kVA e uk), aterramento TN/TT/IT, SPDA e alimentação aérea.
4. Tabela de cabos: seção, comprimento, método e agrupamento, com dimensionamento NBR 5410 sem crédito.
5. Cálculo de rede: curto máximo e mínimo por ponto, queda total, Icu no ponto, seccionamento automático, DPS, seletividade e partida de motor.
6. Diagnóstico com pendências. Valor ausente vira pendência, nunca valor presumido.
7. ⚠ **Curto-circuito por barra impresso no PDF das folhas.** Hoje aparece só no canvas (conferido: `export-pages-pdf.ts` não usa o cálculo de rede). Item 9 do plano.
8. Revisão aprovada e selada: responsável, registro, ART opcional e hash. Histórico de revisões e verificação "íntegra".
9. Exportações: PDF das folhas, memorial (dossiê), lista de materiais em Excel.
10. Faturamento: um plano pago mais um plano de piloto, com Stripe ou Mercado Pago **testado de ponta a ponta** ⚠.
11. ⚠ **Navegação enxuta** no plano vendido: SCADA, Runtime, IoT, Ladder e Studio escondidos por chave de configuração. O código fica.

### Fora do MVP
SCADA/HMI, CCM, Runtime, IoT e bancada, Ladder e FB Studio, geração de projeto inteiro pelo Arquiteto, `/documents`, OCR, importação de DWG, multifilar como entrega principal, idioma inglês e **estudo de arco elétrico como entregável**. O motor usa o modelo IEEE 1584-**2002** (conferido no código). A edição vigente é a de 2018. Até migrar, as etiquetas ficam rotuladas como estimativa indicativa ou escondidas.

### Diferencial competitivo
- **Desenho e cálculo no mesmo modelo.** Concorrentes de desenho (QElectroTech, ProfiCAD, AutoCAD Electrical) não calculam a rede. Concorrentes de cálculo (Ecodial, EasyPower, ETAP) não emitem a prancha do prontuário com carimbo NBR.
- **Normas brasileiras na tela:** NBR 5410, NR-10, NBR 10068/10582, em português.
- **Revisão com prova de integridade** (hash e trilha de auditoria) para o prontuário "mantido atualizado".
- **Não inventa dado.** Isso pesa para quem assina como responsável técnico.
- **No navegador, em reais, sem instalar.** As ferramentas de cálculo citadas são para Windows.

### Fluxo do usuário
1. Landing ou demonstração → cadastro (CAPTCHA) → perfil Empresa ou Autônomo.
2. Onboarding: "Novo prontuário / quadro" ⚠ cria o projeto com folha A3, carimbo pré-preenchido com a empresa e dados da rede pedidos logo no início.
3. Desenho: kits, barramentos, ramais; uma folha por quadro.
4. Tabela de cabos: digita comprimentos e clica em "Dimensionar".
5. Diagnóstico: resolve as pendências (dados de placa não confirmados, Icu, aterramento).
6. Revisão: aprova (nome, CREA, ART) e o sistema sela.
7. Exporta PDF das folhas, memorial e BOM, e entrega ao cliente final.
8. Meses depois a planta muda: abre, altera, o sistema avisa que o canvas mudou desde a última revisão, aprova a revisão seguinte e reexporta.

### Critérios de aceitação
| # | Critério | Como verificar |
|---|---|---|
| A1 | Usuário novo desenha um QGBT (1 trafo, 1 geral, 10 ramais) e exporta o PDF em ≤ 60 min após 15 min de onboarding | Teste com 3 usuários reais no piloto |
| A2 | Curto trifásico máximo por barra difere em ≤ 5 % de um cálculo manual IEC 60909 em 3 casos de referência | Planilha de referência conferida por engenheiro externo |
| A3 | PDF A3 traz moldura, carimbo preenchido, folha "x de n", referências entre folhas **e Ik por barra** | Inspeção visual + teste automatizado |
| A4 | Revisão aprovada é verificada como "íntegra" e uma alteração no banco é detectada como "ADULTERADA" | Teste existente (`revision-seal.test.ts`) + ensaio em staging |
| A5 | Nenhum valor exibido como dado do projeto é presumido | Teste-guarda `real-data-integrity` + revisão de PDF |
| A6 | Usuário de outra empresa não lê nem altera o projeto | Suíte RLS (G-3) verde |
| A7 | Pagamento aprovado ativa o plano em ≤ 2 min; cancelamento rebaixa no vencimento | E2E de faturamento em sandbox (G-4) |
| A8 | Projeto sobrevive a recarregar, a duas abas e a queda de rede sem perda | Testes F-1/F-2 existentes + ensaio manual |

### Segurança e confiabilidade
- Banco ligado em plano sem pausa, migrations aplicadas, **teste de restauração** de backup (RISK-018).
- Suíte RLS das tabelas críticas (`projects`, `diagrams`, `project_versions`, `tenant_memberships`, `subscriptions`, `audit_logs`).
- Sentry configurado com alerta, CAPTCHA ligado nos dois lados, limites de autenticação do Supabase conferidos (RISK-006/026).
- Termos com responsabilidade técnica explícita: a ferramenta não substitui o engenheiro nem a ART. Dados legais (`VITE_LEGAL_*`) preenchidos.
- RISK-004 (sessão em `localStorage`) fica aceito durante o piloto, com a CSP atual. Corrigir antes de 20 clientes.
- Suporte com prazo declarado (WhatsApp, 1 dia útil) e canal de incidente.

---

## Tarefa 3 — Pesquisa de mercado (consultada em 17/12/2026)

### Concorrentes diretos (desenho elétrico e/ou cálculo de rede BT)
| Ferramenta | Preço público | Pontos fortes | Pontos fracos para este público | Fonte |
|---|---|---|---|---|
| **EPLAN Electric P8** | Não publicado. Licença importada, preço em reais conforme câmbio | Padrão de mercado em painéis, automação de documentação | Caro para escritório pequeno, curva de aprendizado; portfólio reorganizado em Basic/Advanced/Pro/Premium na versão 2026 | [EPLAN 2026](https://www.eplan.com/us-en/hidden-pages/eplan-platform-2026), [termos EPLAN BR](https://www.eplan.com/content/dam/eplan/corporate/legal/terms-and-conditions/general/2021/contractual-conditions-eplan-04-2021-br-pt.pdf) |
| **AutoCAD Electrical** (toolset) | Não vendido separado; vem na assinatura do AutoCAD. A página BR mostra R$ 245/R$ 930 mensal e R$ 1.950/R$ 7.480 anual (LT/AutoCAD, ordem a confirmar no site) | Base enorme de usuários de CAD | Não calcula curto por barra; avaliação de usuário cita "expensive, extremely steep learning curve" | [Autodesk BR FAQ](https://www.autodesk.com/br/solutions/autocad-subscription-faq), [comparativo BR](https://www.autodesk.com/br/compare/autocad-vs-autocad-lt), [Capterra](https://www.capterra.com/compare/152595-179916/Electric-P8-vs-AutoCAD-Electrical) |
| **Capital X Panel Designer** (Siemens) | A partir de US$ 1.121,40/ano (Essentials) e US$ 1.751,40/ano (Standard) | No navegador, voltado a painelistas pequenos | Foco em painel, não em prontuário/cálculo NBR; preço em dólar | [Siemens](https://www.siemens.com/en-us/products/capital/offerings/capital-x-panel-designer/pricing/) |
| **SEE Electrical** (IGE+XAO) | Não publicado (planos Launch/Grow/Scale) | Barato frente ao EPLAN | Sem cálculo de rede NBR | [Capterra](https://www.capterra.com/p/173499/Ige-xao/) |
| **EasyPower** (Bentley) | A partir de US$ 1.165/ano (assinatura 12 meses) | Curto, seletividade e arco IEEE 1584/NFPA 70E | Não produz prancha NBR/prontuário; Windows; em dólar | [Bentley](https://www.bentley.com/en/products/easypower/) |
| **ETAP** | Não publicado | Referência em estudos de sistemas de potência | Caro e complexo para escritório pequeno | [ETAP](https://etap.com/power-simulator) |

### Concorrentes indiretos e substitutos
| Ferramenta | Preço | Observação | Fonte |
|---|---|---|---|
| **QElectroTech** | Gratuito (GPL) | Desenha diagramas IEC; sem cálculo nem numeração automática ampla | [qelectrotech.org](https://qelectrotech.org/) |
| **ProfiCAD** | Licença perpétua paga; tabela oficial não lida na pesquisa | Só Windows | [ProfiCAD](https://proficad.com/purchase.aspx) |
| **Ecodial** (Schneider) | Gratuito com cadastro | Calcula rede BT (IEC 60364); não desenha prancha NBR; amarrado ao catálogo do fabricante | [Schneider](https://www.se.com/de/de/download/document/EcoSx_Power_Design_Ecodial_INT) |
| **AltoQi (Builder/Lumine)** | Não encontrado preço oficial | Forte em projeto **predial**, não em quadro industrial/prontuário | [TrustRadius](https://www.trustradius.com/products/altoqi/pricing) |
| CAD genérico + planilha | Já pago pelo cliente | O substituto real mais comum, e o que precisa ser vencido | — |
| Softwares de SST (SOC, RSData) | Não pesquisado | Gerenciam documentos de segurança, **não** desenham nem calculam unifilar | [RSData](https://www.rsdata.com.br/seguranca-do-trabalho/), [SOC](https://www.soc.com.br/en) |

### Lacunas de mercado
1. Não foi encontrado nenhum produto focado em **prontuário NR-10 elétrico** que una desenho, cálculo e revisão. A busca por "software prontuário NR-10" só devolveu SST genérico.
2. Desenho e cálculo vivem em ferramentas separadas; o dado é copiado à mão.
3. Ferramentas de cálculo com preço público estão em dólar e na faixa de US$ 1.100+/ano.

### Barreiras de entrada (para a ElétricAi)
- **Confiança técnica.** Engenheiro assina ART e só troca de ferramenta com cálculo conferido. Mitigação: casos de referência validados publicados.
- **Hábito e arquivos legados em DWG.** Não há importação de DWG. Mitigação: kits e várias folhas tornam o redesenho rápido; DWG entra só se os pilotos pedirem.
- **Fundador sozinho.** Suporte e vendas competem com desenvolvimento. Mitigação: escopo enxuto e no máximo 5 pilotos ao mesmo tempo.
- **Lacunas desta pesquisa:** não há dado público confiável de tamanho de mercado nem de quanto se cobra por prontuário NR-10 (a busca não retornou preços). Isso se valida nas entrevistas.

---

## Tarefa 4 — Modelo comercial (hipóteses a validar com clientes)

Os IDs internos atuais (`free`, `basic`, `pro`, `premium`) podem ser mantidos. Mudar preço exige migration de `plan_limits` (regra do AGENTS.md). A tabela de hoje (rodada 11: R$ 119 / R$ 349 / R$ 890) foi desenhada para o produto inteiro. A proposta abaixo reposiciona os planos pela oferta NR-10.

| Plano | Hipótese de preço | Inclui | Justificativa |
|---|---|---|---|
| **Gratuito** | R$ 0 | 1 projeto, 1 folha, até 15 equipamentos; cálculo completo na tela; PDF com marca d'água; sem revisão selada | Deixa provar o cálculo (o "aha") sem entregar o produto pago |
| **Profissional** (autônomo) | **R$ 149/mês ou R$ 1.490/ano** | 1 usuário, projetos ilimitados, PDF sem marca, memorial, revisões seladas, BOM | Cerca de 1/4 do EasyPower ao câmbio atual (a conferir) e abaixo do AutoCAD da página BR. Um prontuário cobrado pelo engenheiro paga meses de assinatura (**hipótese**: valor do serviço não verificado) |
| **Equipe** | **R$ 449/mês** com 3 usuários + R$ 99 por usuário extra | Colaboração, papéis, biblioteca e catálogo da empresa | Escritórios de 2 a 10 pessoas; preço por lugar escala com o cliente |
| **Empresarial** | Sob consulta, a partir de **R$ 1.500/mês** (hipótese) | Várias plantas, SSO futuro, contrato, SLA, treinamento | Indústria que mantém o próprio prontuário; só depois de 5 clientes |

**Fundadores (pilotos):** 30 % de desconto por 12 meses no plano anual. O mecanismo já existe (`isLaunchEligible`, rodada 11).

### Custos (mensais, fixos)
| Item | Valor | Fonte / observação |
|---|---|---|
| Supabase Pro | a partir de US$ 25/mês; o plano gratuito **pausa após 1 semana sem atividade** | [Supabase pricing](https://supabase.com/pricing), [pausa](https://supabase.com/docs/guides/platform/free-project-pausing) |
| Vercel Pro | obrigatório para cobrar: o Hobby é "restricted to non-commercial personal use". Valor exato a confirmar na página de preços (a busca só mostrou "US$ 20 de crédito mensal") | [Vercel fair use](https://vercel.com/docs/limits/fair-use-guidelines) |
| Sentry, Upstash, Turnstile | Planos gratuitos, limites a conferir em cada site | — |
| Domínio | já existente (a confirmar) | — |

**Ponto de equilíbrio da infraestrutura:** cerca de US$ 45–50/mês, ou seja, **2 assinaturas Profissional** (depois das taxas de pagamento).

### Custos variáveis
- **Pagamento:** Stripe Brasil, 3,99 % + R$ 0,39 por cartão nacional, repasse em 30 dias (citado por terceiros; conferir em [stripe.com/br/pricing](https://stripe.com/br/payments/pricing)). Mercado Pago tem taxas divergentes entre fontes (cartão a partir de 3,08 %, link 3,99 %, Pix de 0,49 % a 0,99 % em empresa) ([MP](https://www.mercadopago.com.br/knowledge-hub/tabela-taxas-tarifas_45243), [calculadora](https://www.calculadoradetaxas.com.br/mercado-pago/taxas)). **Recomendação:** anual por Pix ou boleto pelo Mercado Pago para fundadores (taxa menor, caixa à vista) e cartão mensal pelo Stripe.
- **IA:** o MVP não depende dela. Com o débito de 1 crédito por mensagem (rodada 38) e preços na faixa de US$ 0,14–0,28 por milhão de tokens de entrada nos modelos rápidos citados ([DeepSeek](https://api-docs.deepseek.com/quick_start/pricing)), 400 mensagens/mês de ~7 mil tokens custam **menos de US$ 1** por cliente. O risco é técnico (resposta errada), não financeiro. **Confirmar o modelo vigente**, porque o `deepseek-chat` aparece como descontinuado.
- **Suporte:** o custo real é o tempo do fundador. Estimativa: 3–4 h de onboarding por cliente e 1 h/mês depois. Com 5 clientes, cerca de 8 h/mês, aceitável.

---

## Tarefa 5 — Os primeiros cinco clientes (sem anúncio pago)

**Perfil:** escritório de engenharia elétrica com 1 a 10 pessoas, ou engenheiro autônomo com CREA ativo, que já vende prontuário NR-10, adequação, *as built* ou laudo a indústria, de preferência no polo industrial da região do fundador (visita presencial converte melhor).

**Onde encontrar (dados públicos, sem raspagem em massa, respeitando a LGPD):**
1. LinkedIn: busca manual por "engenheiro eletricista" + "NR-10"/"prontuário"/"laudo" na região; meta de 40 nomes na semana 1.
2. Google Maps: "engenharia elétrica industrial" e "laudo NR-10" na cidade e em cidades vizinhas.
3. Rede pessoal: ex-colegas, professores de engenharia e do SENAI, grupos de WhatsApp e Telegram de eletricistas e engenheiros (participar e ajudar antes de oferecer).
4. Conteúdo próprio: 2 vídeos curtos por semana no LinkedIn ("unifilar com curto por barra em 10 minutos").
5. **Isca gratuita:** tornar pública a calculadora `/calculations` (hoje exige login, conferido) com chamada para "faça o unifilar completo". Ela é 100 % no navegador, sem custo de servidor.

**Abordagem (entrevista primeiro, venda depois):**
- Mensagem curta: "Estou construindo uma ferramenta para manter unifilares do prontuário NR-10 com o curto por barra calculado. Posso te fazer 5 perguntas em 15 min sobre como você faz isso hoje?"
- Perguntas: como faz hoje, quanto tempo leva um quadro, como calcula o curto, quantos prontuários por mês, quanto cobra, o que mais irrita, o que faria trocar de ferramenta.
- Meta: **25 conversas** em 30 dias.

**Demonstração (20 min, roteiro fixo):**
1. Abrir um projeto vazio, preencher dados da rede (concessionária e trafo).
2. Montar um QGBT com kits, 3 ramais.
3. Tabela de cabos → "Dimensionar".
4. Diagnóstico mostrando uma pendência real ("disjuntor sem Icu") e a correção.
5. Curto em cada barra no canvas e no PDF.
6. Aprovar a revisão, exportar o PDF A3 com carimbo, mostrar "revisão íntegra".
7. Perguntar: "Que quadro seu você quer ver aqui?"

**Piloto (30 dias, máximo de 5 simultâneos):**
- Gratuito, com uma condição: o cliente traz **um prontuário real** e dá 15 min por semana de retorno.
- No primeiro quadro, o fundador desenha junto com o cliente (onboarding acompanhado) e registra onde ele trava.
- Critério de sucesso combinado no início: "entregar 1 prontuário real ao seu cliente usando o PDF da ElétricAi".

**Conversão:**
- No dia 21, proposta de fundador: plano anual com 30 % de desconto por 12 meses, Pix ou boleto.
- Contrato simples: termos de uso mais um aditivo de piloto (escopo, suporte, preço travado).
- Se não converter, perguntar o motivo e registrar.

**Feedback:**
- Planilha única com uma linha por pedido: cliente, problema, frequência e decisão (fazer / não agora / não).
- Eventos de uso do produto: projetos criados, revisões aprovadas, PDFs exportados (as contagens já existem em `/settings/platform-metrics`).
- Pergunta fixa semanal: "Se a ElétricAi sumisse amanhã, o que você usaria?"

---

## Tarefa 6 — Plano de 30 dias (em ordem de prioridade)

Esforço estimado em horas de trabalho do fundador com Claude Code. A **frente comercial começa no dia 1, em paralelo**: não esperar o produto "ficar pronto".

| # | Entrega | Resultado esperado | Dependências | Esforço | Risco | Critério de conclusão |
|---|---|---|---|---|---|---|
| 1 | **Lista de 40 prospects + 10 primeiras conversas** | Validar a dor antes de investir mais | Nenhuma | 6 h na semana 1 e 4 h/semana depois | Baixa taxa de resposta | 10 conversas registradas na planilha |
| 2 | **Religar o banco no Supabase Pro e aplicar as migrations pendentes** (`20261217090000`, `20261217100000`) | Produção funcionando sem pausa | Cartão para US$ 25/mês | 3 h | Migration falhar no banco vivo | Migrations em `list_migrations`; chat debita crédito em staging |
| 3 | **Vercel Pro e variáveis de produção** (Sentry, Turnstile nos 2 lados, preços Stripe, `VITE_LEGAL_*`, `VITE_SALES_*`) | Uso comercial permitido; observabilidade ligada | 2 | 3 h | Login quebrar com CAPTCHA mal configurado | Login, cadastro e recuperação funcionando; erro de teste aparece no Sentry |
| 4 | **Backup e teste de restauração** (RISK-018) | Saber que dá para recuperar dados do cliente | 2 | 3 h | Restauração exigir plano maior | Restore em projeto efêmero documentado em `docs/` |
| 5 | **G-3: testes de RLS** das tabelas críticas contra Postgres local (Supabase CLI) | Isolamento entre empresas provado | 2 | 12 h | Achar política furada (bom achar agora) | Suíte verde na CI; caso "empresa A não lê empresa B" para cada tabela |
| 6 | **G-4: fluxo de pagamento de ponta a ponta em sandbox** (checkout → webhook → plano → vencimento) | Cobrar sem erro | 3 | 10 h | Webhook mal configurado no painel | A7 atendido em sandbox do Stripe **e** do Mercado Pago |
| 7 | **Validar os cálculos com engenheiro externo** em 3 casos de referência (QGBT simples, CCM com motores, TT com DR) | Confiança técnica para vender | Contato de 1 engenheiro (rede pessoal ou piloto) | 6 h do fundador + revisão externa | Achar divergência (corrigir antes de vender) | A2 atendido e casos publicados na landing |
| 8 | **Navegação enxuta do plano NR-10** (esconder SCADA, Runtime, IoT, Ladder e Studio por chave) | Menos suporte e mensagem clara | Nenhuma | 6 h | Esconder algo que um piloto usa | Plano vendido mostra só Projetos, Unifilar, Cálculos, Revisões, Exportação e BOM; testes verdes |
| 9 | **Ik por barra no PDF das folhas** (+ etiqueta do barramento) | Atender ao requisito do prontuário no documento entregue | 7 | 8 h | Poluir a prancha | A3 atendido; teste de exportação |
| 10 | **Onboarding "Novo prontuário/quadro"** (modelo A3, carimbo com a empresa, dados da rede no início) e projeto de exemplo realista | Usuário novo chega ao PDF em ≤ 60 min | 8 | 8 h | Exemplo parecer demonstração vazia | A1 medido com 2 pilotos |
| 11 | **Landing focada na oferta + `/calculations` pública** | Isca gratuita e página para o link do LinkedIn | 3 | 6 h | Rota pública vazar dados (a calculadora não usa servidor) | Página no ar; calculadora sem login; testes de rota pública |
| 12 | **3 pilotos ativos** com prontuário real | Uso real e feedback | 1, 3, 8, 10 | 10 h nas semanas 3–4 | Piloto sem tempo | 3 pilotos com pelo menos 1 revisão aprovada |
| 13 | **Converter 1–2 pilotos** em plano anual de fundador | Primeira receita | 6, 12 | 4 h | Objeção de preço | Pagamento confirmado pelo webhook |
| 14 | **Revisão do dia 30: seguir ou mudar** | Decisão com dados | 1, 12, 13 | 2 h | — | Documento curto com os números abaixo |

**Ordem por semana:**
- Semana 1: 1, 2, 3, 4.
- Semana 2: 5, 6, 7 (iniciar), 8.
- Semana 3: 9, 10, 11, piloto 1.
- Semana 4: pilotos 2 e 3, conversão e revisão.

**Critérios de decisão no dia 30:**
- **Seguir:** pelo menos 15 conversas, 3 pilotos usando com prontuário real e pelo menos 1 pagamento.
- **Ajustar a oferta:** muitas conversas e pilotos sem uso. Rever onboarding e o que falta no documento entregue.
- **Mudar de segmento:** menos de 3 pessoas reconhecem a dor em 25 conversas. Próximo candidato pela tabela: documentação de painel para montadoras (módulo 2).

### O que NÃO fazer nestes 30 dias
- Não evoluir SCADA, Runtime, IoT, Ladder ou Studio, nem a geração de projetos por IA.
- Não migrar o arco elétrico para IEEE 1584-2018 agora. Esconder ou rotular, e migrar só se clientes pedirem.
- Não fazer importação de DWG sem pedido repetido de pilotos.
- Não mudar a tabela de preços no código antes das entrevistas. Usar a de fundador manualmente.
- Não fazer anúncio pago.
