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
  embedDocumentChunks: vi.fn(),
  isEmbeddingConfigured: vi.fn(),
  getEmbeddingModel: vi.fn(),
}));

type SelectResult = { data: unknown; error?: string };

interface FakeState {
  selects: SelectResult[];
  errors: Record<string, string>;
  ops: string[];
  inserts: Array<{ table: string; payload: unknown }>;
  filters: Array<{ table: string; op: string; column: string; value: unknown }>;
}

const state = vi.hoisted<FakeState>(() => ({
  selects: [],
  errors: {},
  ops: [],
  inserts: [],
  filters: [],
}));

const DOC_ID = "11111111-1111-4111-8111-111111111111";

function makeNode(table: string) {
  let op = "";
  const node = {
    select: () => {
      if (op !== "insert") op = "select";
      return node;
    },
    insert: (payload: unknown) => {
      op = "insert";
      state.ops.push(`insert:${table}`);
      state.inserts.push({ table, payload });
      return node;
    },
    delete: () => {
      op = "delete";
      state.ops.push(`delete:${table}`);
      return node;
    },
    eq: (column: string, value: unknown) => {
      state.filters.push({ table, op, column, value });
      return node;
    },
    in: (column: string, value: unknown) => {
      state.filters.push({ table, op, column, value });
      return node;
    },
    order: () => node,
    limit: () => node,
    maybeSingle: () => {
      state.ops.push(`select:${table}`);
      const next = state.selects.shift();
      return {
        data: next?.data ?? null,
        error: next?.error ? { message: next.error } : null,
      };
    },
    single: () => {
      if (op === "insert") {
        state.ops.push(`insert-single:${table}`);
        return { data: { id: DOC_ID }, error: null };
      }
      state.ops.push(`select:${table}`);
      const next = state.selects.shift();
      return {
        data: next?.data ?? null,
        error: next?.error ? { message: next.error } : null,
      };
    },
    then: (
      onfulfilled?: ((value: unknown) => unknown) | null,
      onrejected?: ((reason: unknown) => unknown) | null,
    ) => {
      let result: { data: unknown; error: { message: string } | null };
      if (op === "insert") {
        const msg = state.errors[`insert:${table}`];
        result = { data: null, error: msg ? { message: msg } : null };
      } else if (op === "select") {
        const next = state.selects.shift();
        result = {
          data: next?.data ?? null,
          error: (next as { error?: string } | undefined)?.error
            ? { message: (next as { error: string }).error }
            : null,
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
  embedDocumentChunks,
  getEmbeddingModel,
  isEmbeddingConfigured,
} from "@/lib/documents/embeddings.server";
import {
  createKnowledgeDocument,
  deleteKnowledgeDocument,
  listKnowledgeDocuments,
} from "@/lib/documents.functions";

type Handler = (args: {
  data: unknown;
  context: { supabase: unknown; userId: string };
}) => Promise<unknown>;

const mockedEmbedDocumentChunks = vi.mocked(embedDocumentChunks);
const mockedIsEmbeddingConfigured = vi.mocked(isEmbeddingConfigured);
const mockedGetEmbeddingModel = vi.mocked(getEmbeddingModel);

const call = (fn: unknown, data: unknown) =>
  (fn as Handler)({ data, context: { supabase: fakeSupabase, userId: "user-1" } });

const TWO_CHUNK_CONTENT = `${"a".repeat(700)}\n\n${"b".repeat(700)}`;

const queueAccess = (role: string) => {
  state.selects.push({ data: { tenant_id: "tenant-1" } });
  state.selects.push({ data: { role } });
};

const createPayload = () => ({
  title: "Manual do inversor",
  content: TWO_CHUNK_CONTENT,
  fileName: "Manual.pdf",
});

const expectRejection = async (promise: Promise<unknown>) => {
  let caught: unknown;
  try {
    await promise;
  } catch (err) {
    caught = err;
  }
  expect(caught).toBeInstanceOf(Response);
  return caught as Response;
};

beforeEach(() => {
  state.selects.length = 0;
  state.errors = {};
  state.ops.length = 0;
  state.inserts.length = 0;
  state.filters.length = 0;
  mockedEmbedDocumentChunks.mockReset();
  mockedIsEmbeddingConfigured.mockReset();
  mockedGetEmbeddingModel.mockReset();
  mockedIsEmbeddingConfigured.mockReturnValue(true);
  mockedGetEmbeddingModel.mockReturnValue("gemini-embedding-001");
});

describe("createKnowledgeDocument - persistência de embeddings", () => {
  it("grava documento e trechos com embeddings parciais e metadados do modelo", async () => {
    queueAccess("engineer");
    mockedEmbedDocumentChunks.mockResolvedValue({
      vectors: [[0.1234567, 0.2], null],
      embeddedCount: 1,
      status: "partial",
    });

    const result = await call(createKnowledgeDocument, createPayload());

    expect(result).toEqual({
      id: DOC_ID,
      chunks: 2,
      embeddedChunks: 1,
      embeddingStatus: "partial",
    });
    expect(mockedEmbedDocumentChunks).toHaveBeenCalledTimes(1);
    expect(mockedEmbedDocumentChunks).toHaveBeenCalledWith([
      expect.stringContaining("aaaa"),
      expect.stringContaining("bbbb"),
    ]);

    const docInsert = state.inserts.find((i) => i.table === "knowledge_documents");
    expect(docInsert?.payload).toMatchObject({
      tenant_id: "tenant-1",
      metadata: {
        title: "Manual do inversor",
        chunkCount: 2,
        embeddedChunkCount: 1,
        embeddingModel: "gemini-embedding-001",
      },
    });

    const chunkInsert = state.inserts.find((i) => i.table === "knowledge_chunks");
    const chunks = chunkInsert?.payload as Array<{
      document_id: string;
      chunk_text: string;
      embedding: string | null;
      metadata: Record<string, unknown>;
    }>;
    expect(chunks).toHaveLength(2);
    expect(chunks[0].document_id).toBe(DOC_ID);
    expect(chunks[0].embedding).toBe("[0.123457,0.2]");
    expect(chunks[0].metadata).toEqual({
      index: 0,
      title: "Manual do inversor",
      embeddingModel: "gemini-embedding-001",
      embeddingDim: 768,
    });
    expect(chunks[1].embedding).toBeNull();
    expect(chunks[1].metadata).toEqual({ index: 1, title: "Manual do inversor" });
  });

  it("sem chave configurada não chama embeddings e salva com skipped_no_key", async () => {
    queueAccess("admin");
    mockedIsEmbeddingConfigured.mockReturnValue(false);

    const result = await call(createKnowledgeDocument, createPayload());

    expect(mockedEmbedDocumentChunks).not.toHaveBeenCalled();
    expect(result).toEqual({
      id: DOC_ID,
      chunks: 2,
      embeddedChunks: 0,
      embeddingStatus: "skipped_no_key",
    });
    const docInsert = state.inserts.find((i) => i.table === "knowledge_documents");
    expect(docInsert?.payload).toMatchObject({
      metadata: { title: "Manual do inversor", chunkCount: 2, embeddedChunkCount: 0 },
    });
    expect(JSON.stringify(docInsert?.payload)).not.toContain("embeddingModel");
    const chunks = state.inserts.find((i) => i.table === "knowledge_chunks")
      ?.payload as Array<Record<string, unknown>>;
    for (const chunk of chunks) {
      expect(chunk.embedding).toBeNull();
      expect(chunk.metadata).toEqual(
        expect.objectContaining({ title: "Manual do inversor" }),
      );
      expect(chunk.metadata).not.toHaveProperty("embeddingModel");
    }
  });

  it("falha total do provedor ainda salva o documento e retorna failed", async () => {
    queueAccess("admin");
    mockedEmbedDocumentChunks.mockResolvedValue({
      vectors: [null, null],
      embeddedCount: 0,
      status: "failed",
    });

    const result = await call(createKnowledgeDocument, createPayload());

    expect(result).toEqual({
      id: DOC_ID,
      chunks: 2,
      embeddedChunks: 0,
      embeddingStatus: "failed",
    });
    const docInsert = state.inserts.find((i) => i.table === "knowledge_documents");
    expect(docInsert?.payload).toMatchObject({
      metadata: { title: "Manual do inversor", chunkCount: 2, embeddedChunkCount: 0 },
    });
    expect(JSON.stringify(docInsert?.payload)).not.toContain("embeddingModel");
  });

  it("papel viewer é rejeitado antes de embeddings e de qualquer insert", async () => {
    queueAccess("viewer");

    const res = await expectRejection(
      call(createKnowledgeDocument, createPayload()),
    );
    expect(res.status).toBe(403);
    expect(mockedEmbedDocumentChunks).not.toHaveBeenCalled();
    expect(state.inserts).toHaveLength(0);
  });

  it("falha no insert de trechos desfaz o documento pelo id e tenant", async () => {
    queueAccess("admin");
    mockedEmbedDocumentChunks.mockResolvedValue({
      vectors: [[0.1, 0.2], null],
      embeddedCount: 1,
      status: "partial",
    });
    state.errors["insert:knowledge_chunks"] = "falha ao inserir trechos";

    const res = await expectRejection(
      call(createKnowledgeDocument, createPayload()),
    );
    expect(res.status).toBe(500);
    await expect(res.text()).resolves.toContain("falha ao inserir trechos");
    expect(state.ops).toContain("delete:knowledge_documents");
    expect(state.filters).toEqual(
      expect.arrayContaining([
        { table: "knowledge_documents", op: "delete", column: "id", value: DOC_ID },
        {
          table: "knowledge_documents",
          op: "delete",
          column: "tenant_id",
          value: "tenant-1",
        },
      ]),
    );
  });

  it("deleteKnowledgeDocument continua apagando trechos antes do documento", async () => {
    queueAccess("admin");
    state.selects.push({ data: { id: DOC_ID } });
    state.ops.length = 0;

    const result = await call(deleteKnowledgeDocument, { id: DOC_ID });
    expect(result).toEqual({ deleted: true });
    const chunkDelete = state.ops.indexOf("delete:knowledge_chunks");
    const docDelete = state.ops.indexOf("delete:knowledge_documents");
    expect(chunkDelete).toBeGreaterThanOrEqual(0);
    expect(docDelete).toBeGreaterThan(chunkDelete);
  });
});

describe("listKnowledgeDocuments - cobertura semântica", () => {
  const listWith = async (docs: unknown[]) => {
    queueAccess("engineer");
    state.selects.push({ data: docs });
    state.selects.push({
      data: [
        { document_id: "d1" },
        { document_id: "d1" },
        { document_id: "d1" },
        { document_id: "d2" },
        { document_id: "d3" },
      ],
    });
    return (await call(listKnowledgeDocuments, undefined)) as {
      canManage: boolean;
      semanticAvailable: boolean;
      documents: Array<{
        id: string;
        title: string;
        chunkCount: number;
        embeddedChunkCount: number;
      }>;
    };
  };

  const docs = [
    {
      id: "d1",
      source_type: "upload",
      source_id: "manual.pdf",
      metadata: {
        title: "Manual atual",
        embeddingModel: "gemini-embedding-001",
        embeddedChunkCount: 3,
      },
      created_at: "2026-12-16T00:00:00.000Z",
    },
    {
      id: "d2",
      source_type: "manual",
      source_id: null,
      metadata: {
        title: "Modelo antigo",
        embeddingModel: "modelo-antigo",
        embeddedChunkCount: 5,
      },
      created_at: "2026-12-15T00:00:00.000Z",
    },
    {
      id: "d3",
      source_type: "manual",
      source_id: null,
      metadata: null,
      created_at: "2026-12-14T00:00:00.000Z",
    },
  ];

  it("conta trechos embutidos apenas com o modelo atual e dimensão válida", async () => {
    const result = await listWith(docs);

    expect(result.canManage).toBe(true);
    expect(result.semanticAvailable).toBe(true);
    expect(result.documents.map((d) => [d.id, d.chunkCount, d.embeddedChunkCount])).toEqual([
      ["d1", 3, 3],
      ["d2", 1, 0],
      ["d3", 1, 0],
    ]);
  });

  it("sem chave configurada zera a cobertura mesmo com metadata antigo", async () => {
    mockedIsEmbeddingConfigured.mockReturnValue(false);
    const result = await listWith(docs);

    expect(result.semanticAvailable).toBe(false);
    expect(result.documents.every((d) => d.embeddedChunkCount === 0)).toBe(true);
  });

  it("modelo customizado no ambiente só conta documentos desse modelo", async () => {
    mockedGetEmbeddingModel.mockReturnValue("custom-model");
    const result = await listWith([
      {
        ...docs[0],
        id: "d1",
        metadata: { ...docs[0].metadata, embeddedChunkCount: 3 },
      },
      {
        ...docs[1],
        id: "d2",
        metadata: { title: "Custom", embeddingModel: "custom-model", embeddedChunkCount: 2 },
      },
    ]);

    expect(result.semanticAvailable).toBe(true);
    expect(result.documents.map((d) => [d.id, d.embeddedChunkCount])).toEqual([
      ["d1", 0],
      ["d2", 2],
    ]);
  });

  it("valores inválidos ou negativos em metadata viram 0", async () => {
    const result = await listWith([
      {
        ...docs[0],
        id: "d1",
        metadata: {
          title: "Negativo",
          embeddingModel: "gemini-embedding-001",
          embeddedChunkCount: -2,
        },
      },
      {
        ...docs[0],
        id: "d2",
        metadata: {
          title: "Texto",
          embeddingModel: "gemini-embedding-001",
          embeddedChunkCount: "3",
        },
      },
      {
        ...docs[0],
        id: "d3",
        metadata: {
          title: "Infinito",
          embeddingModel: "gemini-embedding-001",
          embeddedChunkCount: Number.POSITIVE_INFINITY,
        },
      },
    ]);

    expect(result.documents.every((d) => d.embeddedChunkCount === 0)).toBe(true);
  });
});
