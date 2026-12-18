# Roteiros de contato e entrevista — semana 1

Objetivo da semana: **aprender**, não vender. Público: escritórios pequenos de engenharia
elétrica e engenheiros autônomos que fazem prontuário NR-10, laudos e projetos de quadros.

## Onde achar os 40 nomes (sem anúncio pago)

- Sua rede direta: colegas de faculdade, ex-colegas de trabalho, CREA local, grupos de WhatsApp de engenharia.
- LinkedIn: busca "engenheiro eletricista" + "NR-10" + sua região; empresas "engenharia elétrica" com 2–20 pessoas.
- Google Maps: "engenharia elétrica", "laudo NR-10", "projeto elétrico" na sua cidade e vizinhas.
- Peça a cada conversa: "Quem mais você conhece que faz prontuário NR-10?" (indicação vale mais que lista fria).

Preencha `prospects-modelo.csv` à medida que avança. Uma linha por pessoa.

## Mensagem A — conhecido ou indicação (WhatsApp/LinkedIn)

> Oi, [nome]! Tudo bem? Estou desenvolvendo uma ferramenta para quem faz prontuário NR-10 e
> diagrama unifilar — cálculo de cabos pela NBR 5410, curto-circuito e documentação. Antes de
> sair vendendo, quero entender como engenheiros fazem isso hoje. Você toparia 20 minutos de
> conversa esta semana? Não é venda — é para eu não construir coisa que ninguém precisa.

## Mensagem B — contato frio

> Olá, [nome]. Vi que a [empresa] faz [laudos/prontuário NR-10/projetos de quadros]. Estou
> pesquisando como escritórios montam diagrama unifilar e memorial de cálculo
> hoje. Posso te fazer 5 perguntas rápidas numa ligação de 15–20 min? Em troca, mostro o que
> estou construindo e você usa grátis durante o piloto, se fizer sentido.

## Follow-up (3–4 dias depois, uma vez só)

> [nome], volto aqui só uma vez: 15 minutos esta semana ou na próxima funciona para você? Se não
> for o momento, sem problema — obrigado!

## Roteiro da conversa (20 min) — ouvir 80 %, falar 20 %

1. Me conta o último prontuário NR-10 (ou projeto de quadro) que você fez. Do começo ao fim.
2. Que ferramenta usou para o unifilar? E para os cálculos (cabo, queda de tensão, curto)?
3. Qual parte demorou mais? Qual parte você mais teme errar?
4. Já teve retrabalho por cálculo ou desenho errado? O que aconteceu?
5. Quanto tempo leva, em média, um prontuário do início à entrega?
6. Quanto você paga hoje em software para isso (por mês ou por ano)?
7. Se uma ferramenta fizesse [a parte que ele citou na 3], quanto valeria para você?
8. (Só no final, se houver tempo) Mostrar o unifilar + cálculos em 3 minutos e perguntar:
   "O que falta para você usar isto num trabalho real?"
9. Quem mais você conhece que faz esse tipo de trabalho?

Anote **frases literais** (coluna `frase_literal`). Não discuta, não defenda o produto, não
prometa funcionalidade.

## Ao final da semana

- Quantas das 10 conversas citaram a mesma dor? (≥ 5 = sinal forte)
- Alguém pediu para usar já? Marque `interesse_piloto = sim` e agende a próxima conversa.
- Atualize o plano de 30 dias com o que ouviu antes de escrever qualquer código novo.

## Registro de pagamento e feedback dos pilotos (P1-5)

1. Receba o pagamento fora do app (Pix, boleto, transferência ou link do Stripe/Mercado Pago).
2. No app, abra **Configurações → Faturamento → Pagamento de fundador**. Busque a empresa pelo nome e informe o plano, os meses, a forma, o valor recebido e a referência (id do Pix, nº do boleto ou link). Cortesia só com valor zero. O registro vai para o log de auditoria e o plano vence ao fim do período.
3. Anote cada sessão com o piloto em `feedback-pilotos-modelo.csv`, com uma linha por sessão. Use a frase literal do cliente, sem resumir. A decisão de mudar preços e `plan_limits` sai dessas linhas, não de impressão.
