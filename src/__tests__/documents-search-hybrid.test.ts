import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tanstack/react-start", () => {
  const passthrough = {
    middleware: (..._args: unknown[]) => passthrough,
    inputValidator: (..._args: unknown[]) => passthrough,
    handler: <T>(fn: T): T => fn,
  };
  return {
    createServerFn: (_opts?: unknown) => ({
      middleware: (..._args: unknown[]) => passthrough,
      inputValidator: (..._args: unknown[]) => passthrough,
      handler: <T>(fn: T): T => fn,
    }),
    createMiddleware: (_opts?: unknown) => {
      const m = {
        middleware: (..._args: unknown[]) => m,
        server: <T>(fn: T): T => fn,
      };
      return m;
    },
  };
});

vi.mock("@tanstack/react-start/server", () => ({
  getRequest: () => undefined,
}));

vi.mock("@/lib/documents/embeddings.server", () => ({
  embedTexts: vi.fn(),
  embedDocumentChunks: vi.fn(),
  isEmbeddingConfigured: vi.fn(),
  getEmbeddingModel: vi.fn(),
}));

type SelectResult = { data: unknown; error?: string };

interface FilterRecord {
  table: string;
  op: string;
  method: string;
  column: string;
  value: unknown;
  operator?: string;
}

interface ChainRecord {
  table: string;
  op: string;
  columns?: unknown;
  filters: FilterRecord[];
}

interface FakeState {
  selects: SelectResult[];
  errors: Record<string, string>;
  chains: ChainRecord[];
  inserts: Array<{ table: string; payload: unknown }>;
}

const state = vi.hoisted<FakeState>(() => ({
  selects: [],
  errors: {},
  chains: [],
  inserts: [],
}));

function makeNode(table: string) {
  let op = "";
  const chain: ChainRecord = { table, op: "", filters: [] };
  state.chains.push(chain);
  const record = (
    method: string,
    column: string,
    value: unknown,
    operator?: string,
  ) => {
    chain.filters.push({ table, op: chain.op, method, column, value, operator });
  };
  const node = {
    select: (columns?: unknown) => {
      if (op !== "insert") {
        op = "select";
        chain.op = "select";
      }
      chain.columns = columns;
      return node;
    },
    insert: (payload: unknown) => {
      op = "insert";
      chain.op = "insert";
      state.inserts.push({ table, payload });
      return node;
    },
    delete: () => {
      op = "delete";
      chain.op = "delete";
      return node;
    },
    ilike: (column: string, value: unknown) => {
      record("ilike", column, value);
      return node;
    },
    not: (column: string, operator: string, value: unknown) => {
      record("not", column, value, operator);
      return node;
    },
    contains: (column: string, value: unknown) => {
      record("contains", column, value);
      return node;
    },
    order: (column: string, value?: unknown) => {
      record("order", column, value);
      return node;
    },
    limit: (value: number) => {
      record("limit", "limit", value);
      return node;
    },
    in: (column: string, value: unknown) => {
      record("in", column, value);
      return node;
    },
    eq: (column: string, value: unknown) => {
      record("eq", column, value);
      return node;
    },
    maybeSingle: () => {
      const next = state.selects.shift();
      return {
        data: next?.data ?? null,
        error: (next as { error?: string } | undefined)?.error
          ? { message: (next as { error: string }).error }
          : null,
      };
    },
    single: () => {
      if (op === "insert") {
        return { data: { id: "doc-1" }, error: null };
      }
      const next = state.selects.shift();
      return {
        data: next?.data ?? null,
        error: (next as { error?: string } | undefined)?.error
          ? { message: (next as { error: string }).error }
          : null,
      };
    },
    then: (
      onfulfilled?: ((value: unknown) => unknown) | null,
      onrejected?: ((reason: unknown) => unknown) | null,
    ) => {
      let result: { data: unknown; error: { message: string } | null };
      if (op === "select") {
        const next = state.selects.shift();
        const err = (next as { error?: string } | undefined)?.error;
        result = {
          data: next?.data ?? null,
          error: err ? { message: err } : null,
        };
      } else {
        const msg = state.errors[`${op}:${table}`];
        result = { data: null, error: msg ? { message: msg } : null };
      }
      return Promise.resolve(result).then(
        onfulfilled as (value: unknown) => unknown,
        onrejected,
      );
    },
  };
  return node;
}

const fakeSupabase = {
  from: (table: string) => makeNode(table),
};

import {
  embedTexts,
  getEmbeddingModel,
  isEmbeddingConfigured,
} from "@/lib/documents/embeddings.server";
import { searchKnowledgeDocuments } from "@/lib/documents.functions";

type Handler = (args: {
  data: unknown;
  context: { supabase: unknown; userId: string };
}) => Promise<unknown>;

const mockedEmbedTexts = vi.mocked(embedTexts);
const mockedIsEmbeddingConfigured = vi.mocked(isEmbeddingConfigured);
const mockedGetEmbeddingModel = vi.mocked(getEmbeddingModel);

const call = (data: unknown) =>
  (searchKnowledgeDocuments as unknown as Handler)({
    data,
    context: { supabase: fakeSupabase, userId: "user-1" },
  }) as Promise<{
    results: Array<{
      chunkId: string;
      documentId: string;
      title: string;
      chunkText: string;
      chunkIndex: number | null;
      createdAt: string;
      matchType: "lexical" | "semantic";
      score?: number;
    }>;
    semanticStatus: string;
  }>;

const queueAccess = (role: string) => {
  state.selects.push({ data: { tenant_id: "tenant-1" } });
  state.selects.push({ data: { role } });
};

const baseDoc = {
  id: "d1",
  tenant_id: "tenant-1",
  source_id: "manual.pdf",
  metadata: { title: "Manual atual" },
  created_at: "2026-12-16T00:00:00.000Z",
};

const richDoc = {
  id: "d2",
  tenant_id: "tenant-1",
  source_id: "rico.pdf",
  metadata: { title: "Manual rico" },
  created_at: "2026-12-15T00:00:00.000Z",
};

const lexChunk = {
  id: "c-lex",
  document_id: "d1",
  chunk_text: "Manual do inversor",
  metadata: { index: 1 },
};

const chunkChains = () =>
  state.chains.filter((c) => c.table === "knowledge_chunks" && c.op === "select");
const docChains = () =>
  state.chains.filter((c) => c.table === "knowledge_documents" && c.op === "select");
const candidateChain = () =>
  chunkChains().find((c) => c.filters.some((f) => f.method === "not"));

beforeEach(() => {
  state.selects.length = 0;
  state.errors = {};
  state.chains.length = 0;
  state.inserts.length = 0;
  mockedEmbedTexts.mockReset();
  mockedIsEmbeddingConfigured.mockReset();
  mockedGetEmbeddingModel.mockReset();
  mockedIsEmbeddingConfigured.mockReturnValue(true);
  mockedGetEmbeddingModel.mockReturnValue("gemini-embedding-001");
  mockedEmbedTexts.mockResolvedValue([[1, 0]]);
});

describe("searchKnowledgeDocuments - degradação e casos de borda", () => {
  it("query que sanitiza para vazio retorna skipped sem consultar chunks", async () => {
    queueAccess("engineer");
    const result = await call({ query: '"%_()', limit: 20 });
    expect(result).toEqual({ results: [], semanticStatus: "skipped" });
    expect(state.chains.filter((c) => c.table.startsWith("knowledge_"))).toHaveLength(0);
  });

  it("sem chave responde apenas literal com unavailable e sem score", async () => {
    queueAccess("engineer");
    state.selects.push({ data: [lexChunk] });
    state.selects.push({ data: [baseDoc] });
    mockedIsEmbeddingConfigured.mockReturnValue(false);

    const result = await call({ query: "inversor", limit: 10 });

    expect(result.semanticStatus).toBe("unavailable");
    expect(mockedEmbedTexts).not.toHaveBeenCalled();
    expect(candidateChain()).toBeUndefined();
    expect(result.results).toHaveLength(1);
    expect(result.results[0]).toMatchObject({
      chunkId: "c-lex",
      documentId: "d1",
      title: "Manual atual",
      chunkIndex: 1,
      matchType: "lexical",
    });
    expect(result.results[0]).not.toHaveProperty("score");
  });

  it("chama embedTexts com vetor da query, taskType e timeout de 8s", async () => {
    queueAccess("engineer");
    state.selects.push({ data: [lexChunk] });
    state.selects.push({ data: [baseDoc] });
    state.selects.push({ data: [] });

    const result = await call({ query: "inversor (principal)", limit: 10 });

    expect(mockedEmbedTexts).toHaveBeenCalledWith(["inversor principal"], {
      taskType: "RETRIEVAL_QUERY",
      timeoutMs: 8000,
    });
    expect(result.semanticStatus).toBe("no_candidates");
  });

  it("falha do embedTexts mantém literais, marca failed e não vaza segredo", async () => {
    queueAccess("engineer");
    state.selects.push({ data: [lexChunk] });
    state.selects.push({ data: [baseDoc] });
    mockedEmbedTexts.mockRejectedValue(
      new Error("GEMINI_API_KEY inválida em process.env.GEMINI_API_KEY"),
    );

    const result = await call({ query: "inversor", limit: 10 });

    expect(result.semanticStatus).toBe("failed");
    expect(result.results.map((r) => r.chunkId)).toEqual(["c-lex"]);
    expect(JSON.stringify(result)).not.toMatch(/GEMINI|API_KEY|process\.env/);
    expect(candidateChain()).toBeUndefined();
  });

  it("erro na consulta de candidatos mantém literais e marca failed", async () => {
    queueAccess("engineer");
    state.selects.push({ data: [lexChunk] });
    state.selects.push({ data: [baseDoc] });
    state.selects.push({ data: null, error: "timeout no banco" });

    const result = await call({ query: "inversor", limit: 10 });

    expect(result.semanticStatus).toBe("failed");
    expect(result.results.map((r) => r.chunkId)).toEqual(["c-lex"]);
    expect(docChains()).toHaveLength(1);
  });

  it("candidatos vazios retornam no_candidates mantendo literais", async () => {
    queueAccess("engineer");
    state.selects.push({ data: [lexChunk] });
    state.selects.push({ data: [baseDoc] });
    state.selects.push({ data: [] });

    const result = await call({ query: "inversor", limit: 10 });

    expect(result.semanticStatus).toBe("no_candidates");
    expect(result.results.map((r) => r.chunkId)).toEqual(["c-lex"]);
    expect(docChains()).toHaveLength(1);
  });

  it("cosseno abaixo de 0.2 resulta em applied sem semânticos", async () => {
    queueAccess("engineer");
    state.selects.push({ data: [lexChunk] });
    state.selects.push({ data: [baseDoc] });
    state.selects.push({
      data: [
        {
          id: "c-low",
          document_id: "d2",
          chunk_text: "Outro assunto",
          metadata: { embeddingModel: "gemini-embedding-001", index: 0 },
          embedding: "[0,1]",
        },
      ],
    });
    mockedEmbedTexts.mockResolvedValue([[1, 0]]);

    const result = await call({ query: "inversor", limit: 10 });

    expect(result.semanticStatus).toBe("applied");
    expect(result.results.map((r) => r.chunkId)).toEqual(["c-lex"]);
    expect(docChains()).toHaveLength(1);
  });
});

describe("searchKnowledgeDocuments - busca híbrida completa", () => {
  it("combina literais e semânticos, remove duplicado e preserva ordem/limite", async () => {
    queueAccess("engineer");
    state.selects.push({ data: [lexChunk] });
    state.selects.push({ data: [baseDoc] });
    state.selects.push({
      data: [
        {
          id: "c-sem",
          document_id: "d2",
          chunk_text: "Partida do inversor",
          metadata: { embeddingModel: "gemini-embedding-001", index: 2 },
          embedding: "[1,0]",
        },
        {
          id: "c-lex",
          document_id: "d1",
          chunk_text: "Manual do inversor",
          metadata: { embeddingModel: "gemini-embedding-001", index: 1 },
          embedding: "[1,0]",
        },
      ],
    });
    state.selects.push({ data: [baseDoc, richDoc] });
    mockedEmbedTexts.mockResolvedValue([[1, 0]]);

    const result = await call({ query: "inversor", limit: 10 });

    expect(result.semanticStatus).toBe("applied");
    expect(result.results.map((r) => r.chunkId)).toEqual(["c-lex", "c-sem"]);
    expect(result.results[0]).not.toHaveProperty("score");
    expect(result.results[1]).toEqual({
      chunkId: "c-sem",
      documentId: "d2",
      title: "Manual rico",
      chunkText: "Partida do inversor",
      chunkIndex: 2,
      createdAt: richDoc.created_at,
      matchType: "semantic",
      score: 1,
    });

    const candidate = candidateChain();
    expect(candidate?.filters).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          method: "not",
          column: "embedding",
          operator: "is",
          value: null,
        }),
        expect.objectContaining({
          method: "contains",
          column: "metadata",
          value: { embeddingModel: "gemini-embedding-001" },
        }),
        expect.objectContaining({
          method: "order",
          column: "created_at",
          value: { ascending: false },
        }),
        expect.objectContaining({ method: "limit", value: 300 }),
      ]),
    );
    expect(candidate?.filters.some((f) => f.method === "ilike")).toBe(false);

    const docsQueries = docChains();
    expect(docsQueries).toHaveLength(2);
    for (const chain of docsQueries) {
      expect(
        chain.filters.some(
          (f) =>
            f.method === "eq" && f.column === "tenant_id" && f.value === "tenant-1",
        ),
      ).toBe(true);
    }
  });

  it("modelo customizado filtra candidatos pelo modelo atual e ignora antigo", async () => {
    queueAccess("engineer");
    state.selects.push({ data: [lexChunk] });
    state.selects.push({ data: [baseDoc] });
    state.selects.push({
      data: [
        {
          id: "c-old",
          document_id: "d2",
          chunk_text: "Modelo antigo",
          metadata: { embeddingModel: "gemini-embedding-001", index: 0 },
          embedding: "[1,0]",
        },
      ],
    });
    mockedIsEmbeddingConfigured.mockReturnValue(true);
    mockedGetEmbeddingModel.mockReturnValue("custom-model");

    const result = await call({ query: "inversor", limit: 10 });

    expect(result.semanticStatus).toBe("applied");
    expect(result.results.map((r) => r.chunkId)).toEqual(["c-lex"]);
    expect(
      candidateChain()?.filters.some(
        (f) =>
          f.method === "contains" &&
          JSON.stringify(f.value) === JSON.stringify({ embeddingModel: "custom-model" }),
      ),
    ).toBe(true);
    expect(docChains()).toHaveLength(1);
  });

  it("descarta semântico cujo documento não veio no mapa do tenant e mantém applied", async () => {
    queueAccess("engineer");
    state.selects.push({ data: [lexChunk] });
    state.selects.push({ data: [baseDoc] });
    state.selects.push({
      data: [
        {
          id: "c-other",
          document_id: "d-outro-tenant",
          chunk_text: "Trecho de outro tenant",
          metadata: { embeddingModel: "gemini-embedding-001", index: 0 },
          embedding: "[1,0]",
        },
      ],
    });
    state.selects.push({ data: [] });

    const result = await call({ query: "inversor", limit: 10 });

    expect(result.semanticStatus).toBe("applied");
    expect(result.results.map((r) => r.chunkId)).toEqual(["c-lex"]);
    expect(docChains()).toHaveLength(2);
  });

  it("repassa limit ao merge (2 literais + 2 semânticos com limit 3)", async () => {
    queueAccess("engineer");
    state.selects.push({
      data: [
        {
          id: "c-l1",
          document_id: "d1",
          chunk_text: "Literal um",
          metadata: { index: 0 },
        },
        {
          id: "c-l2",
          document_id: "d2",
          chunk_text: "Literal dois",
          metadata: { index: 0 },
        },
      ],
    });
    state.selects.push({ data: [baseDoc, richDoc] });
    state.selects.push({
      data: [
        {
          id: "c-s1",
          document_id: "d3",
          chunk_text: "Semântico um",
          metadata: { embeddingModel: "gemini-embedding-001", index: 0 },
          embedding: "[1,0]",
        },
        {
          id: "c-s2",
          document_id: "d4",
          chunk_text: "Semântico dois",
          metadata: { embeddingModel: "gemini-embedding-001", index: 0 },
          embedding: "[1,0]",
        },
      ],
    });
    const doc3 = { ...baseDoc, id: "d3", metadata: { title: "Doc três" } };
    const doc4 = { ...baseDoc, id: "d4", metadata: { title: "Doc quatro" } };
    state.selects.push({ data: [doc3, doc4] });

    const result = await call({ query: "inversor", limit: 3 });

    expect(result.semanticStatus).toBe("applied");
    expect(result.results.map((r) => r.chunkId)).toEqual(["c-l1", "c-l2", "c-s1"]);
    const literal = chunkChains().find((c) =>
      c.filters.some((f) => f.method === "ilike"),
    );
    expect(
      literal?.filters.some((f) => f.method === "limit" && f.value === 3),
    ).toBe(true);
    expect(
      candidateChain()?.filters.some((f) => f.method === "limit" && f.value === 300),
    ).toBe(true);
  });

  it("erro na busca literal continua lançando 500 sem chamar embeddings", async () => {
    queueAccess("engineer");
    state.selects.push({ data: null, error: "permissão negada" });

    let caught: unknown;
    try {
      await call({ query: "inversor", limit: 10 });
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(Response);
    expect((caught as Response).status).toBe(500);
    await expect((caught as Response).text()).resolves.toContain("permissão negada");
    expect(mockedEmbedTexts).not.toHaveBeenCalled();
  });
});
