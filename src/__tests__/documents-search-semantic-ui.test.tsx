// @vitest-environment jsdom
import type React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const {
  listMock,
  createMock,
  deleteMock,
  searchMock,
} = vi.hoisted(() => ({
  listMock: vi.fn(),
  createMock: vi.fn(),
  deleteMock: vi.fn(),
  searchMock: vi.fn(),
}));

vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (opts: { component: React.ComponentType }) => ({
    options: opts,
  }),
  Link: ({ children, ...rest }: { children: React.ReactNode }) => <a {...rest}>{children}</a>,
}));

vi.mock("@tanstack/react-start", () => ({
  useServerFn: <T,>(fn: T): T => fn,
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

vi.mock("@/lib/documents.functions", () => ({
  listKnowledgeDocuments: listMock,
  createKnowledgeDocument: createMock,
  deleteKnowledgeDocument: deleteMock,
  searchKnowledgeDocuments: searchMock,
}));

import { Route } from "@/routes/documents";
import { useI18nStore, ptBR } from "@/lib/i18n";

const Page = (
  Route as unknown as { options: { component: React.ComponentType } }
).options.component;

const doc = {
  id: "doc-1",
  title: "Manual de teste",
  sourceType: "text",
  sourceId: "manual.pdf",
  createdAt: "2026-12-16T00:00:00.000Z",
  chunkCount: 5,
  embeddedChunkCount: 2,
};

const literalResult = {
  chunkId: "c-lex",
  documentId: "doc-1",
  title: "Manual de teste",
  chunkText: "Trecho literal do inversor",
  chunkIndex: 0,
  createdAt: "2026-12-16T00:00:00.000Z",
  matchType: "lexical" as const,
};

const semanticResult = {
  chunkId: "c-sem",
  documentId: "doc-1",
  title: "Manual de teste",
  chunkText: "Trecho semântico sobre partida do motor",
  chunkIndex: 1,
  createdAt: "2026-12-16T00:00:00.000Z",
  matchType: "semantic" as const,
  score: 0.91,
};

function renderPage() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <Page />
    </QueryClientProvider>,
  );
}

const searchInput = () =>
  screen.findByLabelText(ptBR.documents.searchAria) as Promise<HTMLInputElement>;

beforeEach(() => {
  useI18nStore.setState({ locale: "pt-BR" });
  listMock.mockResolvedValue({
    canManage: true,
    semanticAvailable: true,
    documents: [],
  });
  createMock.mockResolvedValue({ id: "doc-1", chunks: 1 });
  deleteMock.mockResolvedValue({ ok: true });
  searchMock.mockResolvedValue({ results: [], semanticStatus: "skipped" });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("/documents - busca com debounce e avisos semânticos", () => {
  it("aguarda 350 ms após a digitação e consulta apenas o último termo", async () => {
    renderPage();
    const input = await searchInput();

    fireEvent.change(input, { target: { value: "m" } });
    fireEvent.change(input, { target: { value: "mo" } });

    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(searchMock).not.toHaveBeenCalled();

    await waitFor(
      () => {
        expect(searchMock).toHaveBeenCalledTimes(1);
      },
      { timeout: 1200 },
    );
    expect(searchMock).toHaveBeenCalledWith({
      data: { query: "mo", limit: 20 },
    });

    fireEvent.change(input, { target: { value: "" } });
    await new Promise((resolve) => setTimeout(resolve, 450));
    expect(searchMock).toHaveBeenCalledTimes(1);
  });

  it("exibe cobertura de embeddings na lista e chip apenas no resultado semântico", async () => {
    listMock.mockResolvedValue({
      canManage: true,
      semanticAvailable: true,
      documents: [doc],
    });
    searchMock.mockResolvedValue({
      semanticStatus: "applied",
      results: [literalResult, semanticResult],
    });

    renderPage();
    const input = await searchInput();
    expect(
      await screen.findByText(
        ptBR.documents.embeddingCoverage
          .replace("{embedded}", "2")
          .replace("{total}", "5"),
      ),
    ).toBeTruthy();

    fireEvent.change(input, { target: { value: "inversor" } });

    expect(await screen.findByText(literalResult.chunkText)).toBeTruthy();
    expect(await screen.findByText(semanticResult.chunkText)).toBeTruthy();
    expect(screen.getByText(ptBR.documents.semanticMatch, { exact: true })).toBeTruthy();
    expect(screen.getAllByText(ptBR.documents.semanticMatch, { exact: true })).toHaveLength(1);
  });

  it("mostra aviso de falha semântica mantendo os resultados literais e sem vazar segredos", async () => {
    searchMock.mockResolvedValue({
      semanticStatus: "failed",
      results: [literalResult],
    });

    renderPage();
    const input = await searchInput();
    fireEvent.change(input, { target: { value: "inversor" } });

    expect(await screen.findByText(literalResult.chunkText)).toBeTruthy();
    expect(await screen.findByText(ptBR.documents.searchSemanticFailed)).toBeTruthy();
    expect(document.body.textContent ?? "").not.toMatch(
      /GEMINI_API_KEY|GEMINI_EMBEDDING_MODEL|process\.env|API_KEY/,
    );
  });

  it.each(["unavailable", "skipped"] as const)(
    "status %s na busca mostra o literal sem aviso de falha semântica",
    async (semanticStatus) => {
      searchMock.mockResolvedValue({
        semanticStatus,
        results: [literalResult],
      });

      renderPage();
      const input = await searchInput();
      fireEvent.change(input, { target: { value: "inversor" } });

      expect(await screen.findByText(literalResult.chunkText)).toBeTruthy();
      expect(screen.queryByText(ptBR.documents.searchSemanticFailed)).toBeNull();
    },
  );

  it("manager vê aviso de busca semântica indisponível quando semanticAvailable é false", async () => {
    listMock.mockResolvedValue({
      canManage: true,
      semanticAvailable: false,
      documents: [doc],
    });

    renderPage();
    expect(await screen.findByText(doc.title)).toBeTruthy();
    expect(await screen.findByText(ptBR.documents.semanticUnavailable)).toBeTruthy();
  });

  it("não mostra aviso de indisponibilidade quando semanticAvailable é true", async () => {
    listMock.mockResolvedValue({
      canManage: true,
      semanticAvailable: true,
      documents: [doc],
    });

    renderPage();
    expect(await screen.findByText(doc.title)).toBeTruthy();
    expect(screen.queryByText(ptBR.documents.semanticUnavailable)).toBeNull();
  });

  it("viewer não vê aviso de indisponibilidade mesmo com semanticAvailable false", async () => {
    listMock.mockResolvedValue({
      canManage: false,
      semanticAvailable: false,
      documents: [doc],
    });

    renderPage();
    expect(await screen.findByText(doc.title)).toBeTruthy();
    expect(screen.queryByText(ptBR.documents.semanticUnavailable)).toBeNull();
  });
});
