// Validação de comandos de diagrama recebidos pela colaboração em tempo real.
//
// O payload de broadcast é dado NÃO CONFIÁVEL: o remetente se declara sozinho
// (senderId não é autenticado pelo Realtime) e o conteúdo pode estar malformado.
// Um comando só é aceito se:
//   1. o envelope tem o formato esperado e cabe no limite de tamanho;
//   2. o tipo do comando (e de cada comando de um Batch) é conhecido, com
//      profundidade e quantidade limitadas;
//   3. aplicar o comando não lança erro;
//   4. o documento RESULTANTE continua válido pelo `DiagramDocSchema`.
// Assim nenhum comando remoto pode deixar o diagrama num estado que o próprio
// editor não conseguiria salvar/abrir, nem travar o editor com exceção.
import { z } from "zod";
import { applyCommand, type Command } from "./commands";
import { DiagramDocSchema, type DiagramDoc } from "./schema";

/** Tamanho máximo do payload serializado (bytes aproximados em UTF-16). */
export const MAX_REMOTE_COMMAND_CHARS = 512 * 1024;
/** Profundidade máxima de Batch aninhado. */
export const MAX_REMOTE_BATCH_DEPTH = 4;
/** Número máximo de comandos (contando os de dentro de Batch). */
export const MAX_REMOTE_COMMAND_COUNT = 5_000;

const KNOWN_COMMAND_TYPES = [
  "AddNode",
  "RemoveNode",
  "MoveNode",
  "RotateNode",
  "UpdateNodeLabel",
  "UpdateNodeParams",
  "AddEdge",
  "RemoveEdge",
  "UpdateEdgeCable",
  "UpdateEdgeWaypoints",
  "UpdateNetworkSettings",
  "SetNodePage",
  "UpdateDrawingSetup",
  "ApplyAiPatch",
  "Batch",
] as const satisfies readonly Command["type"][];

const KNOWN_TYPE_SET: ReadonlySet<string> = new Set(KNOWN_COMMAND_TYPES);

export const RemoteCommandEnvelopeSchema = z.object({
  command: z.object({ type: z.string() }).passthrough(),
  senderId: z.string().min(1).max(64),
  seq: z.number().int().nonnegative(),
});

export type RemoteCommandRejection =
  | "invalid_envelope"
  | "too_large"
  | "own_command"
  | "unknown_command"
  | "too_deep"
  | "too_many_commands"
  | "apply_failed"
  | "invalid_result";

export type RemoteCommandResult =
  | { ok: true; doc: DiagramDoc; command: Command; senderId: string }
  | { ok: false; reason: RemoteCommandRejection };

/** Confere tipos conhecidos, profundidade e quantidade de comandos. */
function checkCommandTree(
  value: unknown,
  depth: number,
  counter: { n: number },
): RemoteCommandRejection | null {
  if (typeof value !== "object" || value === null) return "unknown_command";
  const type = (value as { type?: unknown }).type;
  if (typeof type !== "string" || !KNOWN_TYPE_SET.has(type)) return "unknown_command";
  counter.n += 1;
  if (counter.n > MAX_REMOTE_COMMAND_COUNT) return "too_many_commands";
  if (type === "Batch" || type === "ApplyAiPatch") {
    if (depth >= MAX_REMOTE_BATCH_DEPTH) return "too_deep";
    const children =
      type === "Batch"
        ? (value as { commands?: unknown }).commands
        : (value as { inverse?: unknown }).inverse;
    if (!Array.isArray(children)) return "unknown_command";
    for (const child of children) {
      const err = checkCommandTree(child, depth + 1, counter);
      if (err) return err;
    }
  }
  return null;
}

/**
 * Valida e aplica um comando remoto sobre `doc`. Nunca lança: devolve o motivo
 * da recusa para o chamador registrar/ignorar.
 */
export function applyRemoteCommandSafely(
  doc: DiagramDoc,
  payload: unknown,
  ownUserId: string | null,
): RemoteCommandResult {
  let serialized: string;
  try {
    serialized = JSON.stringify(payload);
  } catch {
    return { ok: false, reason: "invalid_envelope" };
  }
  if (typeof serialized !== "string") return { ok: false, reason: "invalid_envelope" };
  if (serialized.length > MAX_REMOTE_COMMAND_CHARS) return { ok: false, reason: "too_large" };

  const envelope = RemoteCommandEnvelopeSchema.safeParse(payload);
  if (!envelope.success) return { ok: false, reason: "invalid_envelope" };
  if (ownUserId && envelope.data.senderId === ownUserId)
    return { ok: false, reason: "own_command" };

  const treeError = checkCommandTree(envelope.data.command, 0, { n: 0 });
  if (treeError) return { ok: false, reason: treeError };

  // Os tipos foram conferidos acima; o restante do formato é garantido pela
  // validação do documento resultante.
  const command = envelope.data.command as unknown as Command;
  let next: DiagramDoc;
  try {
    next = applyCommand(doc, command);
  } catch {
    return { ok: false, reason: "apply_failed" };
  }
  if (!DiagramDocSchema.safeParse(next).success) return { ok: false, reason: "invalid_result" };
  return { ok: true, doc: next, command, senderId: envelope.data.senderId };
}

/**
 * Tópico do canal de colaboração. Precisa começar por `tenant:<tenant_id>:`
 * para casar com as policies de `realtime.messages` (canal privado: só membros
 * da organização dona do projeto entram).
 */
export function collabTopic(tenantId: string, projectId: string): string {
  return `tenant:${tenantId}:diagram:${projectId}`;
}
