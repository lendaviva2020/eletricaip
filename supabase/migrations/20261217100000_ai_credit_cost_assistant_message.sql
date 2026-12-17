-- Fase 1 (E-3): uma só régua de créditos para todo uso de IA.
--
-- O chat (/chat) e o assistente por editor passam a debitar 1 crédito por
-- mensagem ANTES de chamar o modelo, pela mesma RPC `consume_ai_credits` das
-- demais operações. Antes eles somavam TOKENS brutos (centenas a milhares por
-- resposta) no contador mensal medido em CRÉDITOS (150/400/1500 por plano),
-- esgotando o mês em poucas mensagens — e o assistente não debitava nada antes.
--
-- Idempotente. Sem esta linha a RPC responde `unknown_operation` e o app recusa
-- a mensagem (fail-closed): aplique ANTES de publicar o código desta rodada.
INSERT INTO public.ai_credit_costs (operation, credits, description)
VALUES ('assistant_message', 1, 'Mensagem do chat ou do assistente por editor')
ON CONFLICT (operation) DO NOTHING;
