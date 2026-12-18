# Validação dos cálculos — P0-6

> **Estado (18/12/2026):** os três casos de referência foram calculados à mão e
> comparados com o app; o app está dentro do critério A2 (desvio ≤ 5 %) em
> todos os pontos. O cálculo de referência foi feito pela equipe, **ainda sem
> conferência de um engenheiro independente**. Este documento é o pacote para
> essa conferência: dados de entrada, fórmulas, valores intermediários e
> resultados, com uma coluna em branco para o engenheiro externo.
>
> Teste automático: `src/__tests__/calc-reference-cases.test.ts` (roda em `bun run test`).

## 1. Como conferir

1. Refaça cada caso com o seu método usual (planilha, software próprio ou à mão).
2. Preencha a coluna **Engenheiro externo** das tabelas da seção 4.
3. Se algum valor divergir mais de 5 % da coluna **Referência**, anote o motivo
   (premissa diferente ou erro) na seção 6.
4. Assine a seção 7. Os seus números passam a ser a referência do teste.

O que **não** está em validação aqui: curvas de fabricante, I²t de passagem,
seletividade por catálogo e arco elétrico. O app declara esses pontos como premissa.

## 2. Método do app

| Grandeza | Fórmula | Norma |
| --- | --- | --- |
| Impedância da rede (referida à BT) | ZQ = c·Un²/S"kQ; XQ = 0,995·ZQ; RQ = 0,1·XQ | IEC 60909-0 §6.2 |
| Impedância do transformador | ZT = uk·Un²/Sn; R/X pela relação X/R típica (3,5 até 630 kVA; 6,5 até 2 500 kVA) | IEC 60909-0 §6.3 |
| Cabo (sequência positiva, curto máximo) | R = ρ20·L/S, ρ20 = 0,017241 Ω·mm²/m; X = 0,08 mΩ/m | IEC 60909-0 §6.4 |
| Ik3 máximo | Ik3 = c_max·Un/(√3·\|Z1\|), c_max = 1,10 | IEC 60909-0 eq. 29 |
| Laço fase-terra no secundário (Dyn) | Zlaço = (2·Z1 + Z0)/3, com Z0 = ZT (o triângulo bloqueia a sequência zero da rede) | IEC 60909-0 §6.3.3 |
| Laço do cabo (curto mínimo) | Rfase·kθ + RPE·kθ + j·2X; kθ = 1 + 0,004·(θe − 20), θe = 160 °C (PVC) ou 250 °C (XLPE/EPR) | IEC 60909-0 §7.1.2 |
| Seção do PE | NBR 5410 Tab. 58 (S ≤ 16: igual; 16 < S ≤ 35: 16; S > 35: S/2) | NBR 5410 §6.4.3.1 |
| Ik1 mínimo | Ik1 = c_min·U0/\|Zlaço\|, c_min = 0,95 | IEC 60909-0 eq. 52 |
| Seccionamento automático (TN) | Ik1 mín. no ponto mais distante da zona ≥ Ia, com Ia = 5/10/20 × In (curva B/C/D, limite superior) | NBR 5410 §5.1.2.2.4 |
| TT | Exige DR a montante de toda carga; o Ik1 mín. **não** é calculado (depende de RA e RB) | NBR 5410 §5.1.2.2.4.3 |
| Queda de tensão | Trifásico: √3·Ib·(R·cosφ + X·senφ)/U; monofásico: 2·Ib·(R·cosφ + X·senφ)/U0; ρ70 = 0,017241·[1 + 0,00393·(70 − 20)] ≈ 0,02063; X só a partir de 35 mm²; cosφ 0,86 | NBR 5410 §6.2.7 |
| Corrente de projeto | Ib = soma das cargas a jusante; carga trifásica P/(√3·U·fp), monofásica P/(U0·fp); motor pela corrente de placa | NBR 5410 §6.2.6 |
| Suportabilidade do cabo | t = (k·S/Ik3)², k = 115 (PVC) ou 143 (XLPE); abaixo de 10 ms pede o I²t do disjuntor | NBR 5410 §5.3.5.5 |

**Premissas comuns aos três casos:**
- Fiação interna do quadro (entre dispositivos do mesmo painel) com impedância desprezada.
- Condutor de cobre e transformador Dyn11.
- Queda de tensão com ρ a 70 °C, inclusive em cabo XLPE. Nesse caso o valor fica ~6 % abaixo do cálculo a 90 °C; numa revisão do método, convém usar ρ por isolação.
- R/X do transformador pela tabela típica, não pelas perdas no cobre de placa. Com Pcu de catálogo, o Ik3 nos terminais do trafo praticamente não muda (o |Z| é o mesmo); nos pontos com cabo, a diferença fica abaixo de 1 %.

## 3. Os três casos (dados de entrada)

### Caso A — QGBT simples, TN-S
- **Rede e transformador:** S"k da rede 250 MVA. Transformador T1 de 150 kVA, 13,8 kV/380 V, Dyn11, uk 3,5 % (placa).
- **Alimentador:** T1 → Q0, cabo 120 mm² XLPE, 10 m.
- **Quadro:** Q0 250 A curva C → barramento W1.
- **Circuito L1:** W1 → Q1 50 A curva C → cabo 10 mm² PVC, 45 m → L1, carga trifásica de 22 kW, 380 V, fp 0,92.
- **Circuito L2:** W1 → Q2 20 A curva B (bipolar) → cabo 2,5 mm² PVC, 30 m → L2, carga monofásica de 3 kW, 220 V, fp 1,0.

### Caso B — CCM com motores, TN-C-S
- **Rede e transformador:** S"k da rede 500 MVA. Transformador T1 de 500 kVA, 13,8 kV/380 V, Dyn11, uk 5 %.
- **Alimentador:** T1 → Q0, cabo 240 mm² XLPE, 12 m.
- **CCM:** Q0 800 A curva C → CCM1.
- **Ramais** (todos em partida direta):

| Ramal | Disjuntor | Relé térmico | Motor | Cabo |
| --- | --- | --- | --- | --- |
| M1 | Q1 80 A curva C | F1 70 A | 37 kW, placa 68 A | 25 mm² PVC, 60 m |
| M2 | Q2 25 A curva D | F2 15 A | 7,5 kW, placa 14,9 A | 4 mm² PVC, 120 m |
| M3 | Q3 10 A curva D | F3 6,5 A | 3 kW, placa 6,3 A | 2,5 mm² PVC, 15 m |

### Caso C — quadro em TT
- **Rede e transformador:** S"k da rede não informada (tratada como infinita). Transformador T1 de 112,5 kVA, 13,8 kV/380 V, Dyn11, uk 3,5 %.
- **Alimentador:** T1 → Q0, cabo 50 mm² PVC, 20 m.
- **Quadro:** Q0 160 A curva C → barramento W1.
- **Circuito L1:** W1 → Q1 25 A curva C → DR1 25 A/30 mA → cabo 4 mm² PVC, 35 m → L1, carga monofásica de 5 kW, 220 V, fp 0,92.
- **Circuito L2:** W1 → Q2 32 A curva C → cabo 6 mm² PVC, 25 m → L2, carga trifásica de 15 kW, 380 V, fp 0,92, **sem DR**.

## 4. Resultados

### 4.1 Impedâncias intermediárias (mΩ)

| Caso | ZQ | ZT | Cabo | Z1 do cabo (20 °C) | Zlaço do cabo (quente) |
| --- | --- | --- | --- | --- | --- |
| A | 0,063 + j0,632 | 9,256 + j32,397 | alim. 120 mm² 10 m | 1,437 + j0,800 | 8,276 + j1,600 |
| A | | | L1 10 mm² 45 m | 77,585 + j3,600 | 242,064 + j7,200 |
| A | | | L2 2,5 mm² 30 m | 206,892 + j2,400 | 645,503 + j4,800 |
| B | 0,032 + j0,316 | 3,967 + j13,884 | alim. 240 mm² 12 m | 0,862 + j0,960 | 4,965 + j1,920 |
| B | | | M1 25 mm² 60 m | 41,378 + j4,800 | 165,410 + j9,600 |
| B | | | M2 4 mm² 120 m | 517,230 + j9,600 | 1 613,758 + j19,200 |
| B | | | M3 2,5 mm² 15 m | 103,446 + j1,200 | 322,752 + j2,400 |
| C | 0 (rede infinita) | 12,342 + j43,196 | alim. 50 mm² 20 m | 6,896 + j1,600 | 32,275 + j3,200 |
| C | | | L1 4 mm² 35 m | 150,859 + j2,800 | 470,679 + j5,600 |
| C | | | L2 6 mm² 25 m | 71,838 + j2,000 | 224,133 + j4,000 |

### 4.2 Curto-circuito (kA)

| Caso / ponto | Grandeza | Referência | App | Engenheiro externo |
| --- | --- | --- | --- | --- |
| A / QGBT | Ik3 máx. | 6,798 | 6,80 | |
| A / QGBT | Ik1 mín. | 5,393 | 5,39 | |
| A / L1 | Ik3 máx. | 2,515 | 2,52 | |
| A / L1 | Ik1 mín. | 0,793 | 0,79 | |
| A / L2 | Ik3 máx. | 1,094 | 1,09 | |
| A / L2 | Ik1 mín. | 0,314 | 0,31 | |
| B / CCM | Ik3 máx. | 15,158 | 15,16 | |
| B / CCM | Ik1 mín. | 11,359 | 11,36 | |
| B / M1 | Ik3 máx. | 4,792 | 4,79 | |
| B / M1 | Ik1 mín. | 1,183 | 1,18 | |
| B / M2 | Ik3 máx. | 0,462 | 0,46 | |
| B / M2 | Ik1 mín. | 0,128 | 0,13 | |
| B / M3 | Ik3 máx. | 2,203 | 2,20 | |
| B / M3 | Ik1 mín. | 0,627 | 0,63 | |
| C / quadro | Ik3 máx. | 4,950 | 4,95 | |
| C / L1 | Ik3 máx. | 1,366 | 1,37 | |
| C / L2 | Ik3 máx. | 2,357 | 2,36 | |
| C / todos | Ik1 mín. | não aplicável (TT) | não calculado | |

### 4.3 Queda de tensão total desde o transformador (%)

| Caso / carga | Ib do ramal (A) | Referência | App | Engenheiro externo |
| --- | --- | --- | --- | --- |
| A / L1 (3F) | 36,33 | 1,365 | 1,36 | |
| A / L2 (1F) | 13,64 | 2,682 | 2,69 | |
| B / M1 | 68 | 1,376 | 1,38 | |
| B / M2 | 14,9 | 3,671 | 3,67 | |
| B / M3 | 6,3 | 0,362 | 0,37 | |
| C / L1 (1F) | 24,70 | 3,665 | 3,68 | |
| C / L2 (3F) | 24,77 | 1,013 | 1,01 | |

O app arredonda cada trecho a 2 casas antes de somar (diferença de até 0,01 ponto percentual).

Corrente dos alimentadores: A = 49,97 A, B = 89,2 A, C = 49,48 A. A soma aritmética corresponde à fase mais carregada.

### 4.4 Veredictos

| Caso | Verificação | Resultado esperado | App | Engenheiro externo |
| --- | --- | --- | --- | --- |
| A | Seccionamento automático (TN-S) | Todos garantidos: Q1 Ia 500 A < 793 A; Q2 Ia 100 A < 314 A | igual | |
| A | Suportabilidade térmica | Cabo de L2 (2,5 mm²) suporta 1,8 ms < 10 ms: conferir o I²t do Q2 | igual | |
| B | Seccionamento automático | **Q2 não garante**: Ia = 20 × 25 = 500 A > 128 A. Q1 (800 A < 1 183 A) e Q3 (200 A < 627 A) garantem | igual | |
| C | TT | **L2 sem DR: erro**. L1 protegido pelo DR1 | igual | |

## 5. Divergências encontradas e corrigidas nesta validação

Ao montar os casos, o cálculo à mão não bateu com o app em três pontos. Os três foram corrigidos e os casos de referência agora travam a regressão.

1. **Resistividade do cobre.** A queda de tensão usava ρ = 0,0178 Ω·mm²/m, com o comentário "70 °C". Esse é o valor do cobre a ~20 °C; a 70 °C, ρ ≈ 0,0206. A queda saía **~14 % menor** que a real. Agora o app usa ρ70 = ρ20·[1 + α·50].
   - Afeta: a tabela de cabos, o dimensionamento pela queda, o memorial do dossiê e a calculadora `/calculations`.
2. **Queda monofásica.** O circuito monofásico usava o fator √3 com U0, quando o certo é o fator 2 com U0. A queda saía **~13 % menor**. Agora o fator é 2, tanto na tabela de cabos quanto no dimensionamento pela queda.
3. **Ik1 mínimo no esquema TT.** O app mostrava um "curto mínimo fase-terra" calculado pelo PE metálico até a fonte. No TT, a falta fecha pelos eletrodos de aterramento (RA + RB), e a corrente real é muito menor.
   - Agora o Ik1 mín. não é calculado no TT: a tabela mostra "n/a (TT)" e a folha mostra "proteção por DR".
   - A verificação de choque continua sendo a presença de DR.

Nenhum dos três afetava o curto máximo (Ik3) nem a capacidade de interrupção.

## 6. Observações do engenheiro externo

_(espaço para divergências, premissas diferentes e recomendações)_

## 7. Conferência

| | |
| --- | --- |
| Engenheiro | |
| Registro (CREA/CFT) | |
| Data | |
| Método usado | |
| Conclusão | ☐ dentro de 5 % em todos os pontos ☐ divergências (ver seção 6) |
