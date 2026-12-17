import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/ai/gemini-client.server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/ai/gemini-client.server")>();
  return {
    ...actual,
    getGeminiApiKey: vi.fn(),
    getGeminiClient: vi.fn(),
  };
});

import { getGeminiApiKey, getGeminiClient } from "@/lib/ai/gemini-client.server";
import {
  embedDocumentChunks,
  EmbeddingError,
  embedTexts,
  getEmbeddingModel,
  isEmbeddingConfigured,
  toPublicEmbeddingMessage,
  type EmbeddingErrorCode,
} from "@/lib/documents/embeddings.server";

type EmbedArgs = {
  model: string;
  contents: string[];
  config: {
    taskType: string;
    outputDimensionality: number;
    abortSignal?: AbortSignal;
  };
};

type EmbedResponse = { embeddings?: Array<{ values?: number[] }> };

const embedContent = vi.fn<(args: EmbedArgs) => Promise<EmbedResponse>>();
const mockedGetKey = vi.mocked(getGeminiApiKey);
const mockedGetClient = vi.mocked(getGeminiClient);

const VALID_KEY = "AIza" + "x".repeat(35);
const ORIGINAL_KEY = process.env.GEMINI_API_KEY;
const ORIGINAL_MODEL = process.env.GEMINI_EMBEDDING_MODEL;

const vector = (fill = 0.1): number[] => Array.from({ length: 768 }, () => fill);

const responseFor = (texts: string[]): EmbedResponse => ({
  embeddings: texts.map(() => ({ values: vector() })),
});

const expectEmbeddingError = async (
  promise: Promise<unknown>,
  code: EmbeddingErrorCode,
): Promise<EmbeddingError> => {
  try {
    await promise;
  } catch (err) {
    expect(err).toBeInstanceOf(EmbeddingError);
    const embeddingError = err as EmbeddingError;
    expect(embeddingError.code).toBe(code);
    expect(embeddingError.message).not.toMatch(/GEMINI|API_KEY|process\.env/i);
    expect(toPublicEmbeddingMessage(err)).not.toMatch(/GEMINI|API_KEY|process\.env/i);
    return embeddingError;
  }
  throw new Error("Esperava rejeição com EmbeddingError.");
};

beforeEach(() => {
  mockedGetKey.mockReset();
  mockedGetKey.mockReturnValue(undefined);
  embedContent.mockReset();
  embedContent.mockImplementation(async ({ contents }) => responseFor(contents));
  mockedGetClient.mockReset();
  mockedGetClient.mockReturnValue({
    models: { embedContent },
  } as unknown as ReturnType<typeof getGeminiClient>);
});

afterEach(() => {
  if (ORIGINAL_KEY === undefined) delete process.env.GEMINI_API_KEY;
  else process.env.GEMINI_API_KEY = ORIGINAL_KEY;
  if (ORIGINAL_MODEL === undefined) delete process.env.GEMINI_EMBEDDING_MODEL;
  else process.env.GEMINI_EMBEDDING_MODEL = ORIGINAL_MODEL;
  vi.restoreAllMocks();
});

describe("documents/embeddings.server - configuração", () => {
  it("detecta chave ausente, curta, com espaço e válida", () => {
    expect(isEmbeddingConfigured()).toBe(false);
    mockedGetKey.mockReturnValue("curta");
    expect(isEmbeddingConfigured()).toBe(false);
    mockedGetKey.mockReturnValue("AIza chave com espaco");
    expect(isEmbeddingConfigured()).toBe(false);
    mockedGetKey.mockReturnValue(VALID_KEY);
    expect(isEmbeddingConfigured()).toBe(true);
  });

  it("usa o modelo padrão e permite override por ambiente", () => {
    delete process.env.GEMINI_EMBEDDING_MODEL;
    expect(getEmbeddingModel()).toBe("gemini-embedding-001");
    process.env.GEMINI_EMBEDDING_MODEL = "  custom  ";
    expect(getEmbeddingModel()).toBe("custom");
  });
});

describe("documents/embeddings.server - embedTexts", () => {
  it("rejeita sem chave com MISSING_KEY sem chamar o SDK", async () => {
    await expectEmbeddingError(
      embedTexts(["texto"], { taskType: "RETRIEVAL_DOCUMENT" }),
      "MISSING_KEY",
    );
    expect(embedContent).not.toHaveBeenCalled();
  });

  it("gera embeddings em lotes de 32 com modelo, tarefa, dimensão e sinal", async () => {
    mockedGetKey.mockReturnValue(VALID_KEY);
    process.env.GEMINI_EMBEDDING_MODEL = "modelo-atual";
    const texts = Array.from({ length: 65 }, (_, i) => `texto ${i}`);

    const result = await embedTexts(texts, { taskType: "RETRIEVAL_DOCUMENT" });

    expect(result).toHaveLength(65);
    expect(result.every((v) => v.length === 768)).toBe(true);
    expect(embedContent).toHaveBeenCalledTimes(3);
    expect(embedContent.mock.calls.map(([arg]) => arg.contents.length)).toEqual([32, 32, 1]);
    for (const [arg] of embedContent.mock.calls) {
      expect(arg.model).toBe("modelo-atual");
      expect(arg.config.taskType).toBe("RETRIEVAL_DOCUMENT");
      expect(arg.config.outputDimensionality).toBe(768);
      expect(arg.config.abortSignal).toBeInstanceOf(AbortSignal);
    }
  });

  it("valida resposta malformada e mapeia erros do SDK sem vazar segredo", async () => {
    mockedGetKey.mockReturnValue(VALID_KEY);

    const invalidResponses: EmbedResponse[] = [
      {},
      { embeddings: [] },
      { embeddings: [{ values: vector() }, { values: vector() }] },
      { embeddings: [{}] },
      { embeddings: [{ values: vector().slice(0, 767) }] },
      { embeddings: [{ values: [...vector(), 0.2] }] },
      { embeddings: [{ values: vector().map((v, i) => (i === 0 ? NaN : v)) }] },
      { embeddings: [{ values: vector().map((v, i) => (i === 0 ? Infinity : v)) }] },
      {
        embeddings: [
          { values: vector().map((v, i) => (i === 0 ? (undefined as unknown as number) : v)) },
        ],
      },
    ];

    for (const invalid of invalidResponses) {
      embedContent.mockReset();
      embedContent.mockResolvedValueOnce(invalid);
      await expectEmbeddingError(
        embedTexts(["a"], { taskType: "RETRIEVAL_QUERY" }),
        "BAD_RESPONSE",
      );
      expect(embedContent).toHaveBeenCalledTimes(1);
    }

    const cases: Array<{ error: unknown; code: EmbeddingErrorCode }> = [
      { error: { status: 401, message: "GEMINI_API_KEY inválida" }, code: "AUTH" },
      { error: { status: 429, message: "GEMINI_API_KEY quota" }, code: "RATE_LIMIT" },
      { error: { status: 503, message: "GEMINI_API_KEY indisponível" }, code: "UPSTREAM" },
      { error: new DOMException("abortado GEMINI_API_KEY", "AbortError"), code: "NETWORK" },
    ];
    for (const { error, code } of cases) {
      embedContent.mockReset();
      embedContent.mockRejectedValueOnce(error);
      await expectEmbeddingError(embedTexts(["a"], { taskType: "RETRIEVAL_QUERY" }), code);
      expect(embedContent).toHaveBeenCalledTimes(1);
    }
  });

  it("compartilha o prazo entre lotes (timeout do 2º lote é menor)", async () => {
    mockedGetKey.mockReturnValue(VALID_KEY);
    const timeoutSpy = vi.spyOn(AbortSignal, "timeout");
    let call = 0;
    embedContent.mockImplementation(async ({ contents }) => {
      call += 1;
      if (call === 1) await new Promise((resolve) => setTimeout(resolve, 25));
      return responseFor(contents);
    });

    const texts = Array.from({ length: 33 }, (_, i) => `t${i}`);
    const vectors = await embedTexts(texts, {
      taskType: "RETRIEVAL_DOCUMENT",
      timeoutMs: 500,
    });

    expect(vectors).toHaveLength(33);
    expect(timeoutSpy).toHaveBeenCalledTimes(2);
    const first = timeoutSpy.mock.calls[0]?.[0] as number;
    const second = timeoutSpy.mock.calls[1]?.[0] as number;
    expect(first).toBeGreaterThan(0);
    expect(second).toBeGreaterThan(0);
    expect(second).toBeLessThan(first);
  });
});

describe("documents/embeddings.server - embedDocumentChunks", () => {
  it("sem chave devolve skipped_no_key com vetores nulos", async () => {
    const result = await embedDocumentChunks(["a", "b"]);
    expect(result).toEqual({
      vectors: [null, null],
      embeddedCount: 0,
      status: "skipped_no_key",
    });
    expect(embedContent).not.toHaveBeenCalled();
  });

  it("com chave e lista vazia devolve failed sem chamar o SDK", async () => {
    mockedGetKey.mockReturnValue(VALID_KEY);
    const result = await embedDocumentChunks([]);
    expect(result).toEqual({ vectors: [], embeddedCount: 0, status: "failed" });
    expect(embedContent).not.toHaveBeenCalled();
  });

  it("processa no máximo 120 trechos e preserva o tamanho original", async () => {
    mockedGetKey.mockReturnValue(VALID_KEY);
    const chunks = Array.from({ length: 130 }, (_, i) => `trecho ${i}`);

    const result = await embedDocumentChunks(chunks);

    expect(embedContent).toHaveBeenCalledTimes(4);
    expect(embedContent.mock.calls.map(([arg]) => arg.contents.length)).toEqual([32, 32, 32, 24]);
    expect(result.vectors).toHaveLength(130);
    expect(result.vectors.slice(0, 120).every((v) => Array.isArray(v) && v.length === 768)).toBe(
      true,
    );
    expect(result.vectors.slice(120)).toEqual(Array(10).fill(null));
    expect(result.embeddedCount).toBe(120);
    expect(result.status).toBe("indexed");
  });

  it("preserva lotes anteriores em falha parcial e para na primeira falha", async () => {
    mockedGetKey.mockReturnValue(VALID_KEY);
    embedContent
      .mockImplementationOnce(async ({ contents }) => responseFor(contents))
      .mockRejectedValueOnce(new Error("falha no segundo lote"));

    const chunks = Array.from({ length: 40 }, (_, i) => `trecho ${i}`);
    const result = await embedDocumentChunks(chunks);

    expect(embedContent).toHaveBeenCalledTimes(2);
    expect(result.vectors.slice(0, 32).every((v) => Array.isArray(v))).toBe(true);
    expect(result.vectors.slice(32)).toEqual(Array(8).fill(null));
    expect(result.embeddedCount).toBe(32);
    expect(result.status).toBe("partial");
  });

  it("em falha no primeiro lote devolve failed sem lançar", async () => {
    mockedGetKey.mockReturnValue(VALID_KEY);
    embedContent.mockRejectedValueOnce(new Error("falha total"));

    const result = await embedDocumentChunks(["a", "b"]);
    expect(result).toEqual({
      vectors: [null, null],
      embeddedCount: 0,
      status: "failed",
    });
  });
});
