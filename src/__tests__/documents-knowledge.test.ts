import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  CHUNK_MAX_CHARS,
  DOCUMENT_MAX_CHARS,
  documentTitleFromFileName,
  normalizeDocumentText,
  splitIntoChunks,
} from "@/lib/documents/chunking";
import { en, ptBR } from "@/lib/i18n";

const read = (p: string) => readFileSync(resolve(__dirname, p), "utf8");

describe("documentos/manuais - preparo deterministico do texto", () => {
  it("normaliza quebras de linha, remove NUL e espacos a direita", () => {
    const raw = "Linha 1  \r\nLinha 2\u0000\t\r\n\r\n\r\n\r\nParagrafo";
    expect(normalizeDocumentText(raw)).toBe("Linha 1\nLinha 2\n\nParagrafo");
  });

  it("retorna lista vazia para texto em branco", () => {
    expect(splitIntoChunks("   \n\n\t  ")).toEqual([]);
  });

  it("mantem documento curto em um unico trecho indexado em 0", () => {
    const chunks = splitIntoChunks("Manual do inversor.\n\nProcedimento de partida.");
    expect(chunks).toHaveLength(1);
    expect(chunks[0].index).toBe(0);
    expect(chunks[0].text).toContain("Manual do inversor.");
    expect(chunks[0].text).toContain("Procedimento de partida.");
  });

  it("divide por paragrafos respeitando o limite e propaga sobreposicao", () => {
    const paragraphs = Array.from({ length: 12 }, (_, i) => `P${i} ` + "x".repeat(180));
    const chunks = splitIntoChunks(paragraphs.join("\n\n"), {
      maxChars: 400,
      overlapChars: 80,
    });
    expect(chunks.length).toBeGreaterThan(1);
    for (const c of chunks) {
      expect(c.text.length).toBeLessThanOrEqual(400);
      expect(c.index).toBe(chunks.indexOf(c));
    }
    // O inicio de um trecho seguinte reaproveita a cauda do anterior.
    const firstTail = chunks[0].text.slice(-40).trim();
    expect(chunks[1].text).toContain(firstTail.split(/\s+/).pop()!);
  });

  it("quebra token gigante sem estourar o limite", () => {
    const chunks = splitIntoChunks("a".repeat(2500), { maxChars: 1000, overlapChars: 0 });
    expect(chunks.length).toBeGreaterThanOrEqual(3);
    for (const c of chunks) expect(c.text.length).toBeLessThanOrEqual(1000);
  });

  it("usa limite padrao seguro e titulo derivado do arquivo", () => {
    expect(CHUNK_MAX_CHARS).toBe(1200);
    expect(DOCUMENT_MAX_CHARS).toBe(200_000);
    expect(documentTitleFromFileName("C:\\manuais\\Inversor_WEG_CFW500.pdf")).toBe(
      "Inversor_WEG_CFW500",
    );
    expect(documentTitleFromFileName("manual.txt")).toBe("manual");
  });
});

function leafKeys(obj: Record<string, any>, prefix = ""): string[] {
  return Object.entries(obj).flatMap(([k, v]) => {
    const full = prefix ? `${prefix}.${k}` : k;
    return v && typeof v === "object" ? leafKeys(v, full) : [full];
  });
}

describe("documentos/manuais - i18n e seguranca de rota", () => {
  it("chaves documents.* existem em pt-BR e en (paridade total)", () => {
    const ptKeys = leafKeys(ptBR).sort();
    const enKeys = leafKeys(en).sort();
    expect(ptKeys).toEqual(enKeys);
    const docKeys = ptKeys.filter((k) => k.startsWith("documents."));
    expect(docKeys.length).toBeGreaterThan(20);
    for (const key of [
      "documents.subtitle",
      "documents.listEmptyHint",
      "documents.formFileLabel",
      "documents.formFileTooLarge",
      "documents.fileInputAria",
      "documents.semanticNotice",
      "documents.semanticMatch",
      "documents.embeddingCoverage",
      "documents.searchSemanticFailed",
      "documents.semanticUnavailable",
      "documents.formPdfExtracting",
      "documents.formPdfTooLarge",
      "documents.formPdfTooLong",
      "documents.formPdfTooManyPages",
      "documents.formPdfInvalid",
      "documents.formPdfTimeout",
      "documents.formPdfEmpty",
    ]) {
      expect(docKeys).toContain(key);
    }
    expect(ptKeys).toContain("nav.documents");
  });

  it("textos de documents nao citam segredos ou variaveis de ambiente", () => {
    for (const catalog of [ptBR, en]) {
      const values = Object.values(catalog.documents).map((v) => String(v));
      expect(values.join("\n")).not.toMatch(
        /GEMINI_API_KEY|GEMINI_EMBEDDING_MODEL|process\.env|API_KEY/i,
      );
    }
  });

  it("funcoes de documentos exigem autenticacao, validam entrada e casam o papel do RLS", () => {
    const src = read("../lib/documents.functions.ts");
    expect(src).toContain("requireSupabaseAuth");
    expect(src).toContain('MANAGE_ROLES = new Set(["admin", "engineer"])');
    expect(src).toContain("title: z.string().trim().min(1).max(160)");
    expect(src).toContain("content: z.string().min(1).max(DOCUMENT_MAX_CHARS)");
    expect(src).not.toContain("service_role");
    // Toda escrita e toda leitura de trechos passa por tenant_id/filtro da organizacao.
    expect(src).toContain('.eq("tenant_id", access.tenantId)');
    expect(src).toContain("knowledge_documents");
    expect(src).toContain("knowledge_chunks");
  });

  it("rota /documents usa busca com debounce por tamanho minimo e navegacao", () => {
    const route = read("../routes/documents.tsx");
    expect(route).toContain('createFileRoute("/documents")');
    expect(route).toContain("DOCUMENT_MAX_UPLOAD_BYTES");
    expect(route).toContain("isPdfFile(");
    expect(route).toContain("extractPdfText(");
    expect(route).toContain("PDF_MAX_UPLOAD_BYTES");
    expect(route).toContain(".pdf");
    expect(route).toContain("trimmedSearch.length >= 2");
    expect(route).toContain("350");
    expect(route).toContain("searchKnowledgeDocuments");
    const sidebar = read("../components/app-sidebar.tsx");
    expect(sidebar).toContain('url: "/documents"');
  });

  it("redefinicao de senha passa pelo rate limit server-side", () => {
    const src = read("../routes/reset-password.tsx");
    expect(src).toContain('checkAuthRateLimit({ data: { action: "reset-password" } })');
    expect(src).toContain("passwordPolicyError(");
  });
});
