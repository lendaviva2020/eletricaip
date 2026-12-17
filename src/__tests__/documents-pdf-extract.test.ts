import { beforeEach, describe, expect, it, vi } from "vitest";
import { jsPDF } from "jspdf";

const state = vi.hoisted(() => ({
  mode: "real" as "real" | "fake",
  numPages: 1,
  neverLoad: false,
  documentGate: null as Promise<unknown> | null,
  fakeExtract: null as
    null | ((pdf: unknown, opts: unknown) => Promise<{ totalPages: number; text: unknown }>),
  destroy: vi.fn(async () => {}),
}));

vi.mock("unpdf", async (importOriginal) => {
  const actual = await importOriginal<typeof import("unpdf")>();
  return {
    ...actual,
    getDocumentProxy: vi.fn(async (source: unknown) => {
      if (state.neverLoad) return new Promise(() => {});
      if (state.documentGate) return state.documentGate;
      if (state.mode === "real") {
        return actual.getDocumentProxy(source as Parameters<typeof actual.getDocumentProxy>[0]);
      }
      return {
        numPages: state.numPages,
        loadingTask: { destroy: state.destroy },
      };
    }),
    extractText: vi.fn(async (pdf: unknown, opts: unknown) => {
      if (state.mode === "real") {
        return actual.extractText(
          pdf as Parameters<typeof actual.extractText>[0],
          opts as Parameters<typeof actual.extractText>[1],
        );
      }
      if (!state.fakeExtract) throw new Error("fakeExtract não configurado");
      return state.fakeExtract(pdf, opts);
    }),
  };
});

import { extractText } from "unpdf";
import { DOCUMENT_MAX_CHARS } from "@/lib/documents/chunking";
import {
  extractPdfText,
  isPdfFile,
  PDF_EXTRACT_TIMEOUT_MS,
  PDF_MAX_PAGES,
  PDF_MAX_UPLOAD_BYTES,
  PDF_MIN_LETTERS,
  PDF_MIN_TEXT_CHARS,
  PdfExtractError,
  type PdfExtractErrorCode,
} from "@/lib/documents/pdf-extract";

const mockedExtractText = vi.mocked(extractText);

const useFake = (
  over: Partial<{
    numPages: number;
    text: unknown;
    reject: Error;
    neverResolve: boolean;
    totalPages: number;
  }> = {},
) => {
  state.mode = "fake";
  state.numPages = over.numPages ?? 1;
  state.fakeExtract = over.neverResolve
    ? () => new Promise(() => {})
    : async () => {
        if (over.reject) throw over.reject;
        return {
          totalPages: over.totalPages ?? state.numPages,
          text: "text" in over ? over.text : "texto",
        };
      };
};

const expectPdfError = async (promise: Promise<unknown>, code: PdfExtractErrorCode) => {
  let caught: unknown;
  try {
    await promise;
  } catch (err) {
    caught = err;
  }
  expect(caught).toBeInstanceOf(PdfExtractError);
  expect((caught as PdfExtractError).code).toBe(code);
  return caught as PdfExtractError;
};

const bytes = (): ArrayBuffer => new Uint8Array([1, 2, 3, 4]).buffer;

const textPdf = (): ArrayBuffer => {
  const doc = new jsPDF();
  doc.text("Manual de manutencao eletrica do painel principal QGBT", 10, 10);
  doc.text("Subestacao de entrada com transformador de 1000 kVA", 10, 20);
  return doc.output("arraybuffer");
};

const emptyPdf = (): ArrayBuffer => {
  const doc = new jsPDF();
  doc.rect(10, 10, 50, 50);
  return doc.output("arraybuffer");
};

beforeEach(() => {
  state.mode = "real";
  state.numPages = 1;
  state.neverLoad = false;
  state.documentGate = null;
  state.fakeExtract = null;
  state.destroy.mockClear();
  mockedExtractText.mockClear();
});

describe("documents/pdf-extract - detecção e limites", () => {
  it("expõe as constantes exatas", () => {
    expect(PDF_MAX_UPLOAD_BYTES).toBe(15 * 1024 * 1024);
    expect(PDF_MAX_PAGES).toBe(500);
    expect(PDF_EXTRACT_TIMEOUT_MS).toBe(20_000);
    expect(PDF_MIN_TEXT_CHARS).toBe(40);
    expect(PDF_MIN_LETTERS).toBe(20);
  });

  it("detecta PDF por extensão (caixa alta) ou MIME", () => {
    expect(isPdfFile({ name: "manual.PDF", type: "" })).toBe(true);
    expect(isPdfFile({ name: "manual.bin", type: "application/pdf" })).toBe(true);
    expect(isPdfFile({ name: "notas.txt", type: "text/plain" })).toBe(false);
    expect(isPdfFile({ name: "foto.png", type: "image/png" })).toBe(false);
  });
});

describe("documents/pdf-extract - extração real com unpdf", () => {
  it("extrai texto de PDF de uma página", async () => {
    const result = await extractPdfText(textPdf());
    expect(result.pages).toBe(1);
    expect(result.text.length).toBeGreaterThanOrEqual(PDF_MIN_TEXT_CHARS);
    expect(result.text).toMatch(/Manual de manutencao eletrica/i);
    expect(result.text).not.toMatch(/\r/);
  });

  it("PDF sem camada de texto resulta em PDF_EMPTY_TEXT", async () => {
    await expectPdfError(extractPdfText(emptyPdf()), "PDF_EMPTY_TEXT");
  });

  it("bytes inválidos resultam em PDF_INVALID", async () => {
    await expectPdfError(extractPdfText(bytes()), "PDF_INVALID");
  });
});

describe("documents/pdf-extract - regras e falhas controladas", () => {
  it("exige 40 caracteres não brancos e 20 letras Unicode", async () => {
    useFake({ text: "1234567890".repeat(6) });
    await expectPdfError(extractPdfText(bytes()), "PDF_EMPTY_TEXT");

    useFake({ text: "A".repeat(19) + "!".repeat(30) });
    await expectPdfError(extractPdfText(bytes()), "PDF_EMPTY_TEXT");

    useFake({ text: "A".repeat(20) + "!".repeat(20) });
    const accepted = await extractPdfText(bytes());
    expect(accepted.text).toBe("A".repeat(20) + "!".repeat(20));
    expect(accepted.pages).toBe(1);
  });

  it("texto normalizado acima de DOCUMENT_MAX_CHARS resulta em PDF_TOO_LONG", async () => {
    useFake({ text: "A ".repeat(100_001) });
    await expectPdfError(extractPdfText(bytes()), "PDF_TOO_LONG");
    expect("A ".repeat(100_001).length).toBeGreaterThan(DOCUMENT_MAX_CHARS);
  });

  it("rejeita 501 páginas sem extrair e aceita 500", async () => {
    useFake({ numPages: 501 });
    await expectPdfError(extractPdfText(bytes()), "PDF_TOO_MANY_PAGES");
    expect(mockedExtractText).not.toHaveBeenCalled();
    expect(state.destroy).toHaveBeenCalledTimes(1);

    useFake({
      numPages: 500,
      text: "A".repeat(20) + "!".repeat(20),
    });
    const result = await extractPdfText(bytes());
    expect(result.pages).toBe(500);
    expect(state.destroy).toHaveBeenCalledTimes(2);
  });

  it("falha de extração ou text não-string resulta em PDF_INVALID", async () => {
    useFake({ reject: new Error("parser quebrado") });
    await expectPdfError(extractPdfText(bytes()), "PDF_INVALID");

    useFake({ text: undefined });
    await expectPdfError(extractPdfText(bytes()), "PDF_INVALID");

    useFake({ text: 123 });
    await expectPdfError(extractPdfText(bytes()), "PDF_INVALID");
    expect(state.destroy).toHaveBeenCalledTimes(3);
  });

  it("respeita o timeout e ainda destrói o loadingTask", async () => {
    useFake({ neverResolve: true });
    await expectPdfError(extractPdfText(bytes(), { timeoutMs: 10 }), "PDF_TIMEOUT");
    expect(state.destroy).toHaveBeenCalledTimes(1);
  });

  it("aplica o timeout também quando o carregamento do PDF trava", async () => {
    state.mode = "fake";
    state.neverLoad = true;
    const started = Date.now();
    await expectPdfError(extractPdfText(bytes(), { timeoutMs: 15 }), "PDF_TIMEOUT");
    expect(Date.now() - started).toBeLessThan(1_000);
  });

  it("destrói o loadingTask se o PDF resolve depois do timeout", async () => {
    state.mode = "fake";
    let resolveLoad!: (value: unknown) => void;
    state.documentGate = new Promise((resolve) => {
      resolveLoad = resolve;
    });
    await expectPdfError(extractPdfText(bytes(), { timeoutMs: 10 }), "PDF_TIMEOUT");
    resolveLoad({ numPages: 1, loadingTask: { destroy: state.destroy } });
    await vi.waitFor(() => expect(state.destroy).toHaveBeenCalledTimes(1));
  });

  it("destroy que rejeita não mascara o erro original", async () => {
    useFake({ text: "1234567890".repeat(6) });
    state.destroy.mockRejectedValueOnce(new Error("destroy falhou"));
    await expectPdfError(extractPdfText(bytes()), "PDF_EMPTY_TEXT");
    expect(state.destroy).toHaveBeenCalledTimes(1);
  });
});
