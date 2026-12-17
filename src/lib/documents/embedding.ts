/**
 * Helpers puros para embeddings e busca híbrida de documentos/manuais.
 *
 * Sem rede, sem Node/React: apenas vetores, cosseno, ranking e merge.
 */
export const EMBEDDING_MODEL_DEFAULT = "gemini-embedding-001";
export const EMBEDDING_DIMENSIONS = 768;
export const EMBED_MAX_CHUNKS = 120;
export const EMBED_BATCH_SIZE = 32;
export const EMBED_DOC_TIMEOUT_MS = 20_000;
export const SEMANTIC_QUERY_TIMEOUT_MS = 8_000;
export const SEMANTIC_CANDIDATE_LIMIT = 300;
export const SEMANTIC_MIN_SIMILARITY = 0.2;

export type SemanticSearchStatus =
  | "applied"
  | "failed"
  | "unavailable"
  | "no_candidates"
  | "skipped";

export interface SemanticCandidate {
  chunkId: string;
  documentId: string;
  chunkText: string;
  metadata: unknown;
  embedding: unknown;
}

export type RankedEmbedding = SemanticCandidate & { score: number };

export interface SearchResult {
  chunkId: string;
  documentId: string;
  title: string;
  chunkText: string;
  chunkIndex: number | null;
  createdAt: string;
  matchType: "lexical" | "semantic";
  score?: number;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

export function serializeEmbedding(values: number[]): string {
  if (values.length === 0 || !values.every(isFiniteNumber)) {
    throw new RangeError("Embedding deve ser um vetor não vazio de números finitos.");
  }
  return JSON.stringify(values.map((v) => Number(v.toFixed(6))));
}

export function parseEmbedding(raw: unknown, expectedDim?: number): number[] | null {
  if (typeof raw !== "string") return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!Array.isArray(parsed) || parsed.length === 0) return null;
  if (expectedDim !== undefined && parsed.length !== expectedDim) return null;
  if (!parsed.every(isFiniteNumber)) return null;
  return parsed;
}

export function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length !== b.length || a.length === 0) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    const av = a[i];
    const bv = b[i];
    if (!isFiniteNumber(av) || !isFiniteNumber(bv)) return 0;
    dot += av * bv;
    normA += av * av;
    normB += bv * bv;
  }
  if (normA === 0 || normB === 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

function embeddingModelOf(metadata: unknown): string | null {
  if (typeof metadata !== "object" || metadata === null || Array.isArray(metadata)) {
    return null;
  }
  const model = (metadata as { embeddingModel?: unknown }).embeddingModel;
  return typeof model === "string" ? model : null;
}

export function rankEmbeddings(
  query: number[],
  candidates: SemanticCandidate[],
  opts: { currentModel: string; limit: number },
): RankedEmbedding[] {
  if (query.length === 0 || !query.every(isFiniteNumber)) return [];
  if (opts.limit <= 0) return [];

  const scored: Array<RankedEmbedding & { rawScore: number }> = [];
  for (const candidate of candidates) {
    if (embeddingModelOf(candidate.metadata) !== opts.currentModel) continue;
    const vector = parseEmbedding(candidate.embedding, query.length);
    if (!vector) continue;
    const rawScore = cosineSimilarity(query, vector);
    if (!Number.isFinite(rawScore) || rawScore < SEMANTIC_MIN_SIMILARITY) continue;
    scored.push({ ...candidate, rawScore, score: Number(rawScore.toFixed(4)) });
  }

  scored.sort((a, b) => {
    if (b.rawScore !== a.rawScore) return b.rawScore - a.rawScore;
    if (a.chunkId < b.chunkId) return -1;
    if (a.chunkId > b.chunkId) return 1;
    return 0;
  });

  return scored.slice(0, opts.limit).map(({ rawScore: _rawScore, ...rest }) => rest);
}

export function mergeSearchResults(
  lexical: SearchResult[],
  semantic: SearchResult[],
  limit: number,
): SearchResult[] {
  if (limit <= 0) return [];
  const merged: SearchResult[] = [];
  const seen = new Set<string>();
  for (const item of lexical) {
    seen.add(item.chunkId);
    if (merged.length < limit) merged.push(item);
  }
  for (const item of semantic) {
    if (seen.has(item.chunkId)) continue;
    seen.add(item.chunkId);
    if (merged.length < limit) merged.push(item);
  }
  return merged;
}
