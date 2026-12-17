/**
 * Embeddings Gemini para documentos/manuais — SOMENTE servidor.
 *
 * Gera vetores com `gemini-embedding-001` (768 dimensões) em lotes e expõe
 * mensagens públicas de erro sem citar variáveis de ambiente.
 */
import {
  getGeminiApiKey,
  getGeminiClient,
  mapGeminiError,
  validateGeminiKey,
} from "@/lib/ai/gemini-client.server";
import {
  EMBED_BATCH_SIZE,
  EMBED_DOC_TIMEOUT_MS,
  EMBED_MAX_CHUNKS,
  EMBEDDING_DIMENSIONS,
  EMBEDDING_MODEL_DEFAULT,
} from "@/lib/documents/embedding";

export type EmbeddingErrorCode =
  | "MISSING_KEY"
  | "AUTH"
  | "RATE_LIMIT"
  | "UPSTREAM"
  | "NETWORK"
  | "BAD_RESPONSE";

const PUBLIC_MESSAGES: Record<EmbeddingErrorCode, string> = {
  MISSING_KEY: "Recurso de busca semântica não configurado no servidor.",
  AUTH: "Falha de autenticação com o provedor de embeddings.",
  RATE_LIMIT: "Limite de requisições do provedor de embeddings atingido. Aguarde um pouco.",
  UPSTREAM: "Provedor de embeddings temporariamente indisponível.",
  NETWORK: "Falha de rede ao contatar o provedor de embeddings.",
  BAD_RESPONSE: "Resposta inválida do provedor de embeddings.",
};

export class EmbeddingError extends Error {
  readonly code: EmbeddingErrorCode;

  constructor(code: EmbeddingErrorCode, message?: string) {
    super(message ?? PUBLIC_MESSAGES[code]);
    this.name = "EmbeddingError";
    this.code = code;
  }
}

export type EmbeddingTaskType = "RETRIEVAL_DOCUMENT" | "RETRIEVAL_QUERY";

export type DocumentEmbeddingStatus = "indexed" | "partial" | "skipped_no_key" | "failed";

export interface DocumentEmbeddingResult {
  vectors: Array<number[] | null>;
  embeddedCount: number;
  status: DocumentEmbeddingStatus;
}

export function isEmbeddingConfigured(): boolean {
  return validateGeminiKey(getGeminiApiKey()).ok;
}

export function getEmbeddingModel(): string {
  return process.env.GEMINI_EMBEDDING_MODEL?.trim() || EMBEDDING_MODEL_DEFAULT;
}

export function toPublicEmbeddingMessage(err: unknown): string {
  if (err instanceof EmbeddingError) return PUBLIC_MESSAGES[err.code];
  return PUBLIC_MESSAGES.BAD_RESPONSE;
}

function mapToEmbeddingCode(err: unknown): EmbeddingErrorCode {
  const mapped = mapGeminiError(err);
  switch (mapped.code) {
    case "AUTH_401":
    case "INVALID_KEY_FORMAT":
      return "AUTH";
    case "RATE_LIMIT_429":
      return "RATE_LIMIT";
    case "UPSTREAM_5XX":
      return "UPSTREAM";
    case "NETWORK":
      return "NETWORK";
    default:
      return "BAD_RESPONSE";
  }
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function validateEmbeddingsResponse(response: unknown, expectedCount: number): number[][] {
  const embeddings =
    typeof response === "object" && response !== null
      ? (response as { embeddings?: unknown }).embeddings
      : undefined;
  if (!Array.isArray(embeddings) || embeddings.length !== expectedCount) {
    throw new EmbeddingError("BAD_RESPONSE");
  }

  const vectors: number[][] = [];
  for (const item of embeddings) {
    const values =
      typeof item === "object" && item !== null
        ? (item as { values?: unknown }).values
        : undefined;
    if (!Array.isArray(values) || values.length !== EMBEDDING_DIMENSIONS) {
      throw new EmbeddingError("BAD_RESPONSE");
    }
    const vector: number[] = [];
    for (const value of values) {
      if (!isFiniteNumber(value)) throw new EmbeddingError("BAD_RESPONSE");
      vector.push(value);
    }
    vectors.push(vector);
  }
  return vectors;
}

export async function embedTexts(
  texts: string[],
  opts: { taskType: EmbeddingTaskType; timeoutMs?: number },
): Promise<number[][]> {
  const apiKey = getGeminiApiKey();
  if (!validateGeminiKey(apiKey).ok || !apiKey) {
    throw new EmbeddingError("MISSING_KEY");
  }
  if (texts.length === 0) return [];

  const deadline = Date.now() + (opts.timeoutMs ?? EMBED_DOC_TIMEOUT_MS);
  const vectors: number[][] = [];

  for (let offset = 0; offset < texts.length; offset += EMBED_BATCH_SIZE) {
    const batch = texts.slice(offset, offset + EMBED_BATCH_SIZE);
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw new EmbeddingError("NETWORK");

    const signal =
      typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function"
        ? AbortSignal.timeout(Math.max(1, Math.ceil(remaining)))
        : undefined;

    try {
      const response = await getGeminiClient().models.embedContent({
        model: getEmbeddingModel(),
        contents: batch,
        config: {
          taskType: opts.taskType,
          outputDimensionality: EMBEDDING_DIMENSIONS,
          ...(signal ? { abortSignal: signal } : {}),
        },
      });
      vectors.push(...validateEmbeddingsResponse(response, batch.length));
    } catch (err) {
      if (err instanceof EmbeddingError) throw err;
      throw new EmbeddingError(mapToEmbeddingCode(err));
    }
  }

  return vectors;
}

export async function embedDocumentChunks(
  chunks: string[],
  opts?: { timeoutMs?: number },
): Promise<DocumentEmbeddingResult> {
  const vectors: Array<number[] | null> = chunks.map(() => null);
  if (chunks.length === 0) {
    return { vectors, embeddedCount: 0, status: "failed" };
  }
  if (!isEmbeddingConfigured()) {
    return { vectors, embeddedCount: 0, status: "skipped_no_key" };
  }

  const target = Math.min(chunks.length, EMBED_MAX_CHUNKS);
  const deadline = Date.now() + (opts?.timeoutMs ?? EMBED_DOC_TIMEOUT_MS);
  let embeddedCount = 0;

  for (let offset = 0; offset < target; offset += EMBED_BATCH_SIZE) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) break;
    const batch = chunks.slice(offset, Math.min(offset + EMBED_BATCH_SIZE, target));
    try {
      const batchVectors = await embedTexts(batch, {
        taskType: "RETRIEVAL_DOCUMENT",
        timeoutMs: remaining,
      });
      if (batchVectors.length !== batch.length) break;
      for (let i = 0; i < batchVectors.length; i++) {
        vectors[offset + i] = batchVectors[i];
      }
      embeddedCount += batchVectors.length;
    } catch {
      break;
    }
  }

  const status: DocumentEmbeddingStatus =
    embeddedCount === 0 ? "failed" : embeddedCount === target ? "indexed" : "partial";
  return { vectors, embeddedCount, status };
}
