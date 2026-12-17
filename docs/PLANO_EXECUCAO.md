# Plano de execução — EletricAI (2026-11-16)

Levantamento feito no código e no banco de produção (`rvaaxvdimggztjxoktvy`), com
evidência de arquivo:linha. Regra: **nada exibido como real pode ser inventado**.
Simulação é permitida apenas quando a tela declara que é simulação.

Legenda: ✅ funcional com dados reais · 🟡 funcional com lacunas · 🔴 dado falso exibido como real · ⚪ não existe

---

## 1. Estado de cada editor

| Editor | Estado | O que funciona de verdade | Lacunas |
|---|---|---|---|
| Unifilar | ✅ | Canvas Pixi, terminais IEC 60947, reparo de conexões, IA com patch validado, numeração IEC 81346, verificação ao vivo (Documentação EletricAI) | Folhas/páginas múltiplas; cabeçalho/carimbo por folha |
| Multifilar | ✅ | Gerado do unifilar com cores NBR 5410 e réguas `-X1` | Edição manual de bornes pontes/jumpers |
| Ladder | ✅ | Runtime de varredura puro (contatos, bobinas, TON/TOF/TP/TONR, CTU/CTD/CTUD, comparadores, matemática, lógica, MOVE, conversões — `lib/ladder/scan-core.ts:439-650`), IL/ST, validador, verificação de E-STOP | Referência cruzada bobina ↔ contatos dentro do editor |
| FB Electric Studio (FBD/LAD) | ✅ | **FBD e Studio unificados** (2026-11-16): um só editor de blocos com biblioteca IEC completa, aba ST, programa gerado do unifilar, migração automática dos projetos antigos e blocos FBD do CLP como páginas | — |
| PLC | 🟡 | Rack com validação, variáveis, blocos, ST, PLCopen XML | 🔴 **barra lateral era uma árvore fictícia fixa** (`editor-plc-sidebar.tsx:4-8`, corrigido); sem download para CLP físico (bloqueado de propósito — regra 21) |
| SCADA/HMI | ✅ | Telas, tags, alarmes ISA-18.2, sandbox de scripts, CCM de motores | Curvas senoidais só no projeto de demonstração rotulado (aceitável); 🔴 busca de widgets inoperante (corrigido) |
| Simulação | 🟡 | Planta determinística, cenários, ponte Unifilar→Ladder, estudos elétricos | 🔴 **gráficos inventavam ~1200 rpm/12 A quando um runtime REAL conectado informava 0** (`sim-canvas.tsx:212-221`, corrigido); 🔴 simulador local emitia alarme fixo "Sobrecorrente M-02" em qualquer projeto e ciclo OB1 aleatório (`runtime-client.ts:172-187`, corrigido) |
| Cálculos (`/calculations`) | ✅ | Motor, queda de tensão, curto IEC 60909, demanda, harmônicas, aterramento | — |
| Dossiê / Exportação | ✅ | Memorial, BOM, documentação de painel (dispositivos, fios, bornes, cabos, referência cruzada), Excel saneado, PLCopen | — |

## 2. Telas fora dos editores

| Tela | Estado | Observação |
|---|---|---|
| Dashboard | ✅ | Projetos, créditos e telemetria reais (`getDashboardTelemetry`) |
| Analytics | ✅ | Uso de IA e telemetria reais |
| Faturamento | 🟡 | 🔴 **gráfico "Consumo (7 dias)" era um vetor de zeros fixo** (`settings.billing.tsx:129-141`, corrigido com `ai_usage_events` real) |
| Métricas da plataforma | ✅ | RPC agregada real |
| Equipe, clientes, notificações, segurança, MFA | ✅ | Dados do banco |
| Centro de operações | ✅ | Funções de servidor reais |
| Realtime/IoT | ✅ | Depende de dispositivos cadastrados (hoje 0 no banco) |
| Catálogo | ✅ | **Catálogo da empresa** (`tenant_catalog_items`, RLS por organização) começa vazio; o cliente escolhe: cadastro manual, planilha CSV/XLSX ou busca na API gratuita da Mouser (preço/estoque reais, reconsultados no servidor, botão "Atualizar preços"). Ativar a Mouser: `MOUSER_API_KEY` na Vercel. Catálogo global da plataforma segue vazio e só aparece quando tiver itens |
| IA (arquiteto/chat) | 🟡 | 🔴 **base normativa vazia** (`normative_chunks` = 0) e busca que **nunca encontrava palavras acentuadas** (`ai-architect.functions.ts:406-420`) — corrigido nesta rodada |
| Documentos/manuais | ✅ | Tela `/documents` (2026-12-16): upload de texto/arquivo `.txt/.md/.csv/.json`, PDF com camada de texto (extração no cliente via `unpdf`; limites 15 MiB/500 páginas/200 mil caracteres) ou colar conteúdo, divisão determinística em trechos (`lib/documents/chunking.ts`), embeddings Gemini (`gemini-embedding-001`, 768 dimensões) nos primeiros 120 trechos gravados em `knowledge_chunks.embedding` (JSON) com metadados do modelo, busca híbrida (literal + semântica) com degradação graciosa, e exclusão; usa as tabelas `knowledge_documents`/`knowledge_chunks` existentes. Escrita restrita a admin/engineer (igual à RLS). Pendentes explícitas: OCR/PDF digitalizado, armazenamento binário em `files`/`file_versions`, pgvector e backfill de embeddings |

## 3. Executado nesta rodada

1. Simulação: removidos os valores inventados; com runtime real, mostra exatamente o que o runtime envia.
2. Simulador local: alarme de sobrecorrente só para motores que existem no projeto e quando a corrente simulada passa do limite; ciclo OB1 medido de verdade.
3. Faturamento: gráfico de 7 dias com chamadas e créditos reais por dia.
4. PLC: barra lateral com hardware, variáveis e blocos **do projeto aberto**, navegação por clique e busca.
5. Busca funcionando nas barras de PLC e SCADA e na biblioteca do FB Electric Studio.
6. IA: base normativa EletricAI (resumos técnicos próprios, sem reproduzir texto de norma) e busca insensível a acento.

### Rodada 2026-12-16 (documentos, BOM←catálogo, reset e testes)

1. **Documentos/manuais** (`/documents`, `lib/documents/*`, `lib/documents.functions.ts`): upload de arquivo de texto (≤ 1 MB), PDF com camada de texto (extração no cliente, limites 15 MiB/500 páginas/200 mil caracteres) ou cola de conteúdo, normalização e trechos determinísticos, embeddings Gemini (`gemini-embedding-001`, 768 dimensões) dos primeiros 120 trechos gravados em `knowledge_chunks.embedding` (JSON) com metadados do modelo, busca híbrida com degradação para literal, lista com contagem/cobertura e exclusão em cascata lógica (trechos primeiro). Auth + papel admin/engineer na escrita; RLS do tenant em leitura/escrita. Entrada em sidebar, menu mobile e command palette. Pendências explícitas: OCR/PDF digitalizado, armazenamento binário, pgvector e backfill.
2. **BOM ← catálogo da empresa**: além do preço BRL, casamento único agora completa `manufacturer` e `description` quando estão em branco no item (nunca sobrescreve texto do usuário); servidor seleciona/valida/grava os três campos.
3. **Reset de senha**: `/reset-password` passa por `checkAuthRateLimit({ action: "reset-password" })` antes de `updateUser`, fechando a lacuna do RISK-006.
4. **Testes**: `src/test/setup-env.ts` fornece `localStorage` em memória no jsdom (Node 25+ expõe global experimental indefinido que quebrava 42 testes em 10 arquivos); `vitest.config.ts` registra o setup. Testes novos em `documents-knowledge.test.ts` e casos extras em `legal-seo-bom-xref.test.tsx`.

## 4. Próximas etapas (ordem recomendada)

| # | Item | Por quê | Depende de você? |
|---|---|---|---|
| 1 | ~~Catálogo real~~ — feito (2026-11-16): catálogo por empresa + Mouser. Pendente: criar a chave gratuita da Mouser e configurar `MOUSER_API_KEY`; ~~ligar o BOM ao catálogo da empresa~~ — feito (2026-11-16, ampliado 2026-12-16 com fabricante/descrição) | BOM com preço real | Só a chave da Mouser |
| 2 | ~~Referência cruzada dentro do editor Ladder~~ — feito (2026-11-16: `ladder-xref-panel.tsx`) | Ver contatos de cada bobina enquanto programa | Não |
| 3 | ~~Unifilar com várias folhas e carimbo~~ — feito (2026-11-21: `drawing-pages.test.ts`, PDF das folhas) | Projetos grandes e documentação de entrega | Não |
| 4 | ~~Tela de documentos/manuais (upload + busca)~~ — feito parcialmente (2026-12-16: `/documents`, texto + PDF com texto + embeddings e busca híbrida); OCR/binário pendentes | Usa as tabelas `knowledge_*` já existentes | Não |
| 5 | Política RLS exigindo `aal2` para quem tem MFA | Fecha o MFA no acesso direto ao banco | Não (exige migration — não criada nesta rodada) |
| 6 | Proteção contra senhas vazadas | Exige plano Pro do Supabase | **Sim** — plano |
| 7 | Fusão das 57 regras RLS duplicadas, tabela por tabela | Desempenho, sem mudar quem vê o quê | Não (exige migration — não criada nesta rodada) |
| 8 | ~~Regenerar `types.ts` do banco e remover `untyped()`~~ — feito (2026-11-21, 33ª rodada; sem `untyped(` no `src/`) | Tipagem real das tabelas novas | Não |
