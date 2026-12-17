import { describe, expect, it } from "vitest";
import {
  cosineSimilarity,
  EMBEDDING_DIMENSIONS,
  EMBEDDING_MODEL_DEFAULT,
  EMBED_BATCH_SIZE,
  EMBED_DOC_TIMEOUT_MS,
  EMBED_MAX_CHUNKS,
  mergeSearchResults,
  parseEmbedding,
  rankEmbeddings,
  SEMANTIC_CANDIDATE_LIMIT,
  SEMANTIC_MIN_SIMILARITY,
  SEMANTIC_QUERY_TIMEOUT_MS,
  serializeEmbedding,
  type SearchResult,
  type SemanticCandidate,
} from "@/lib/documents/embedding";

const candidate = (over: Partial<SemanticCandidate> = {}): SemanticCandidate => ({
  chunkId: "c1",
  documentId: "d1",
  chunkText: "trecho",
  metadata: { embeddingModel: "gemini-embedding-001" },
  embedding: JSON.stringify([1, 0]),
  ...over,
});

const unitVectorWithCosine = (cos: number): string =>
  JSON.stringify([cos, Math.sqrt(1 - cos * cos)]);

const result = (over: Partial<SearchResult> = {}): SearchResult => ({
  chunkId: "chunk-1",
  documentId: "doc-1",
  title: "Manual",
  chunkText: "conteúdo",
  chunkIndex: 0,
  createdAt: "2026-12-16T00:00:00.000Z",
  matchType: "lexical",
  ...over,
});

describe("documents/embedding - módulo puro", () => {
  it("expõe as constantes exatas", () => {
    expect(EMBEDDING_MODEL_DEFAULT).toBe("gemini-embedding-001");
    expect(EMBEDDING_DIMENSIONS).toBe(768);
    expect(EMBED_MAX_CHUNKS).toBe(120);
    expect(EMBED_BATCH_SIZE).toBe(32);
    expect(EMBED_DOC_TIMEOUT_MS).toBe(20_000);
    expect(SEMANTIC_QUERY_TIMEOUT_MS).toBe(8_000);
    expect(SEMANTIC_CANDIDATE_LIMIT).toBe(300);
    expect(SEMANTIC_MIN_SIMILARITY).toBe(0.2);
  });

  it("serializa vetores arredondando em 6 casas e rejeita inválidos", () => {
    expect(serializeEmbedding([0.12345678, -0.0000004, 1])).toBe("[0.123457,0,1]");
    expect(() => serializeEmbedding([])).toThrow(RangeError);
    expect(() => serializeEmbedding([NaN])).toThrow(RangeError);
    expect(() => serializeEmbedding([Infinity])).toThrow(RangeError);
  });

  it("faz parse de JSON de números finitos e rejeita o resto", () => {
    const serialized = serializeEmbedding([0.5, -0.25, 1]);
    expect(parseEmbedding(serialized)).toEqual([0.5, -0.25, 1]);
    expect(parseEmbedding(serialized, 3)).toEqual([0.5, -0.25, 1]);

    expect(parseEmbedding("[1,2]", 3)).toBeNull();
    expect(parseEmbedding("não-json")).toBeNull();
    expect(parseEmbedding('[1,"2"]')).toBeNull();
    expect(parseEmbedding("[1,null]")).toBeNull();
    expect(parseEmbedding("[]")).toBeNull();
    expect(parseEmbedding({})).toBeNull();
    expect(parseEmbedding([1, 2])).toBeNull();
  });

  it("calcula cosseno e trata dimensão diferente ou vetor nulo como 0", () => {
    expect(cosineSimilarity([1, 0], [1, 0])).toBe(1);
    expect(cosineSimilarity([1, 0], [0, 1])).toBe(0);
    expect(cosineSimilarity([1, 0], [-1, 0])).toBe(-1);
    expect(cosineSimilarity([1, 0], [1, 0, 0])).toBe(0);
    expect(cosineSimilarity([0, 0], [1, 0])).toBe(0);
  });

  it("ranqueia respeitando corte bruto, modelo, dimensão e desempate estável", () => {
    const ranked = rankEmbeddings(
      [1, 0],
      [
        candidate({ chunkId: "b-limite", embedding: unitVectorWithCosine(0.2) }),
        candidate({ chunkId: "a-limite", embedding: unitVectorWithCosine(0.2) }),
        candidate({ chunkId: "abaixo", embedding: unitVectorWithCosine(0.1999) }),
        candidate({ chunkId: "outro-modelo", metadata: { embeddingModel: "outro" } }),
        candidate({ chunkId: "sem-modelo", metadata: null }),
        candidate({ chunkId: "invalido", embedding: "lixo" }),
        candidate({ chunkId: "nulo", embedding: null }),
        candidate({ chunkId: "dimensao", embedding: JSON.stringify([1, 0, 0]) }),
        candidate({ chunkId: "arredonda", embedding: unitVectorWithCosine(0.987654) }),
      ],
      { currentModel: "gemini-embedding-001", limit: 10 },
    );

    expect(ranked.map((r) => r.chunkId)).toEqual(["arredonda", "a-limite", "b-limite"]);
    expect(ranked[1].score).toBe(0.2);
    expect(ranked[2].score).toBe(0.2);
    expect(ranked[0].score).toBe(0.9877);
  });

  it("respeita limit e devolve vazio para query inválida", () => {
    const candidates = [
      candidate({ chunkId: "c1", embedding: JSON.stringify([1, 0]) }),
      candidate({ chunkId: "c2", embedding: JSON.stringify([0.9, Math.sqrt(1 - 0.81)]) }),
      candidate({ chunkId: "c3", embedding: JSON.stringify([0.5, Math.sqrt(0.75)]) }),
    ];
    expect(
      rankEmbeddings([1, 0], candidates, { currentModel: "gemini-embedding-001", limit: 2 }),
    ).toHaveLength(2);
    expect(
      rankEmbeddings([], candidates, { currentModel: "gemini-embedding-001", limit: 3 }),
    ).toEqual([]);
    expect(
      rankEmbeddings([NaN, 0], candidates, { currentModel: "gemini-embedding-001", limit: 3 }),
    ).toEqual([]);
    expect(rankEmbeddings([1, 0], [], { currentModel: "gemini-embedding-001", limit: 3 })).toEqual(
      [],
    );
  });

  it("faz merge preservando literais e removendo semânticos repetidos", () => {
    const lexical = [
      result({ chunkId: "lex-1", title: "L1" }),
      result({ chunkId: "lex-2", title: "L2" }),
    ];
    const semantic = [
      result({ chunkId: "lex-1", matchType: "semantic", score: 0.99 }),
      result({ chunkId: "sem-1", matchType: "semantic", score: 0.8 }),
      result({ chunkId: "sem-1", matchType: "semantic", score: 0.8 }),
      result({ chunkId: "sem-2", matchType: "semantic", score: 0.7 }),
    ];

    const merged = mergeSearchResults(lexical, semantic, 3);
    expect(merged.map((r) => r.chunkId)).toEqual(["lex-1", "lex-2", "sem-1"]);
    expect(merged[0].matchType).toBe("lexical");
    expect(merged[2].score).toBe(0.8);
  });
});
