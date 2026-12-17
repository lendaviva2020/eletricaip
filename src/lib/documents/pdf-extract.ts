/**
 * Extração de texto de PDF no navegador — módulo puro de orquestração.
 *
 * O `unpdf` é importado dinamicamente só dentro de `extractPdfText` para não
 * entrar no bundle inicial; nenhum byte do arquivo sai do navegador.
 */
import {
  DOCUMENT_MAX_CHARS,
  normalizeDocumentText,
} from "@/lib/documents/chunking";

export const PDF_MAX_UPLOAD_BYTES = 15 * 1024 * 1024;
export const PDF_MAX_PAGES = 500;
export const PDF_EXTRACT_TIMEOUT_MS = 20_000;
export const PDF_MIN_TEXT_CHARS = 40;
export const PDF_MIN_LETTERS = 20;

export type PdfExtractErrorCode =
  | "PDF_TOO_MANY_PAGES"
  | "PDF_TIMEOUT"
  | "PDF_INVALID"
  | "PDF_EMPTY_TEXT"
  | "PDF_TOO_LONG";

const DEFAULT_MESSAGES: Record<PdfExtractErrorCode, string> = {
  PDF_TOO_MANY_PAGES: "PDF com páginas demais.",
  PDF_TIMEOUT: "Tempo esgotado ao extrair o texto do PDF.",
  PDF_INVALID: "PDF inválido ou ilegível.",
  PDF_EMPTY_TEXT: "PDF sem camada de texto aproveitável.",
  PDF_TOO_LONG: "Texto do PDF acima do limite.",
};

export class PdfExtractError extends Error {
  readonly code: PdfExtractErrorCode;

  constructor(code: PdfExtractErrorCode, message?: string) {
    super(message ?? DEFAULT_MESSAGES[code]);
    this.name = "PdfExtractError";
    this.code = code;
  }
}

export function isPdfFile(file: { name: string; type: string }): boolean {
  return (
    file.name.toLowerCase().endsWith(".pdf") || file.type === "application/pdf"
  );
}

export async function extractPdfText(
  bytes: ArrayBuffer,
  opts?: { timeoutMs?: number },
): Promise<{ text: string; pages: number }> {
  const timeoutMs = opts?.timeoutMs ?? PDF_EXTRACT_TIMEOUT_MS;
  const { getDocumentProxy, extractText } = await import("unpdf");

  let pdf: Awaited<ReturnType<typeof getDocumentProxy>> | null = null;
  try {
    try {
      pdf = await getDocumentProxy(new Uint8Array(bytes));
    } catch {
      throw new PdfExtractError("PDF_INVALID");
    }

    if (pdf.numPages > PDF_MAX_PAGES) {
      throw new PdfExtractError("PDF_TOO_MANY_PAGES");
    }

    let timer: ReturnType<typeof setTimeout> | undefined;
    let text: unknown;
    try {
      text = await Promise.race([
        extractText(pdf, { mergePages: true }).then((result) => result.text),
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(new PdfExtractError("PDF_TIMEOUT")),
            timeoutMs,
          );
        }),
      ]);
    } catch (err) {
      if (err instanceof PdfExtractError) throw err;
      throw new PdfExtractError("PDF_INVALID");
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }

    if (typeof text !== "string") {
      throw new PdfExtractError("PDF_INVALID");
    }

    const normalized = normalizeDocumentText(text);
    if (normalized.replace(/\s/g, "").length < PDF_MIN_TEXT_CHARS) {
      throw new PdfExtractError("PDF_EMPTY_TEXT");
    }
    if ((normalized.match(/\p{L}/gu)?.length ?? 0) < PDF_MIN_LETTERS) {
      throw new PdfExtractError("PDF_EMPTY_TEXT");
    }
    if (normalized.length > DOCUMENT_MAX_CHARS) {
      throw new PdfExtractError("PDF_TOO_LONG");
    }

    return { text: normalized, pages: pdf.numPages };
  } finally {
    if (pdf) {
      try {
        await pdf.loadingTask.destroy();
      } catch {
        // Destruição é melhor esforço; não mascara o erro original.
      }
    }
  }
}
