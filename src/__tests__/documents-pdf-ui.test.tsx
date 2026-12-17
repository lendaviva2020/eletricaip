// @vitest-environment jsdom
import type React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const { listMock, createMock, deleteMock, searchMock, extractPdfMock } = vi.hoisted(() => ({
  listMock: vi.fn(),
  createMock: vi.fn(),
  deleteMock: vi.fn(),
  searchMock: vi.fn(),
  extractPdfMock: vi.fn(),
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

vi.mock("@/lib/documents/pdf-extract", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/documents/pdf-extract")>();
  return {
    ...actual,
    extractPdfText: extractPdfMock,
  };
});

import { Route } from "@/routes/documents";
import { useI18nStore, ptBR } from "@/lib/i18n";
import { PdfExtractError, PDF_MAX_UPLOAD_BYTES } from "@/lib/documents/pdf-extract";

const Page = (Route as unknown as { options: { component: React.ComponentType } }).options
  .component;

function makePdfFile(name = "Inversor_WEG_CFW500.pdf", size = 1024): File {
  const file = new File(["%PDF-1.7"], name, { type: "application/pdf" });
  Object.defineProperty(file, "size", { value: size });
  Object.defineProperty(file, "arrayBuffer", {
    value: vi.fn(async () => new Uint8Array([37, 80, 68, 70]).buffer),
  });
  return file;
}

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

const fileInput = () =>
  screen.findByLabelText(ptBR.documents.fileInputAria) as Promise<HTMLInputElement>;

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
  extractPdfMock.mockReset();
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("formulário /documents - upload de PDF", () => {
  it("extrai PDF, mostra status, bloqueia submit e preenche título/conteúdo", async () => {
    let resolveExtract!: (value: { text: string; pages: number }) => void;
    extractPdfMock.mockReturnValue(
      new Promise<{ text: string; pages: number }>((resolve) => {
        resolveExtract = resolve;
      }),
    );

    renderPage();
    const input = await fileInput();
    expect(input.getAttribute("accept")).toContain(".pdf");

    fireEvent.change(input, { target: { files: [makePdfFile()] } });

    const status = await screen.findByRole("status");
    expect(status.textContent).toBe(ptBR.documents.formPdfExtracting);
    const submit = screen.getByRole("button", {
      name: ptBR.documents.formSubmit,
    }) as HTMLButtonElement;
    expect(submit.disabled).toBe(true);

    const text = "Manual do inversor de frequência.\n\nProcedimento de partida.";
    resolveExtract({ text, pages: 2 });

    await waitFor(() => {
      expect((screen.getByLabelText(ptBR.documents.formTitleLabel) as HTMLInputElement).value).toBe(
        "Inversor_WEG_CFW500",
      );
      expect(
        (screen.getByLabelText(ptBR.documents.formContentLabel) as HTMLTextAreaElement).value,
      ).toBe(text);
    });
    await waitFor(() => {
      expect(
        (
          screen.getByRole("button", {
            name: ptBR.documents.formSubmit,
          }) as HTMLButtonElement
        ).disabled,
      ).toBe(false);
    });
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.getByText(ptBR.documents.semanticNotice)).toBeTruthy();
  });

  it.each([
    ["PDF_TOO_MANY_PAGES", ptBR.documents.formPdfTooManyPages],
    ["PDF_TIMEOUT", ptBR.documents.formPdfTimeout],
    ["PDF_INVALID", ptBR.documents.formPdfInvalid],
    ["PDF_EMPTY_TEXT", ptBR.documents.formPdfEmpty],
    ["PDF_TOO_LONG", ptBR.documents.formPdfTooLong],
  ] as const)("erro %s mostra a mensagem traduzida e não preenche conteúdo", async (code, msg) => {
    extractPdfMock.mockRejectedValue(new PdfExtractError(code));

    renderPage();
    const input = await fileInput();
    fireEvent.change(input, { target: { files: [makePdfFile()] } });

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe(msg);
    expect(
      (screen.getByLabelText(ptBR.documents.formContentLabel) as HTMLTextAreaElement).value,
    ).toBe("");
  });

  it("PDF acima de 15 MiB é recusado sem chamar a extração", async () => {
    renderPage();
    const input = await fileInput();
    fireEvent.change(input, {
      target: { files: [makePdfFile("grande.pdf", PDF_MAX_UPLOAD_BYTES + 1)] },
    });

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe(ptBR.documents.formPdfTooLarge);
    expect(extractPdfMock).not.toHaveBeenCalled();
  });

  it("PDF exatamente no limite de 15 MiB é extraído", async () => {
    const text = "Manual técnico no limite exato de tamanho do arquivo PDF.";
    extractPdfMock.mockResolvedValue({ text, pages: 1 });

    renderPage();
    const input = await fileInput();
    fireEvent.change(input, {
      target: { files: [makePdfFile("limite.pdf", PDF_MAX_UPLOAD_BYTES)] },
    });

    await waitFor(() => {
      expect(
        (screen.getByLabelText(ptBR.documents.formContentLabel) as HTMLTextAreaElement).value,
      ).toBe(text);
    });
    expect(extractPdfMock).toHaveBeenCalledTimes(1);
    expect(extractPdfMock.mock.calls[0][0]).toBeInstanceOf(ArrayBuffer);
  });

  it("arquivo .txt segue o fluxo de texto sem chamar a extração de PDF", async () => {
    const file = new File(["conteúdo do arquivo texto"], "manual.txt", {
      type: "text/plain",
    });
    Object.defineProperty(file, "text", {
      value: vi.fn(async () => "conteúdo do arquivo texto"),
    });

    renderPage();
    const input = await fileInput();
    fireEvent.change(input, { target: { files: [file] } });

    await waitFor(() => {
      expect(
        (screen.getByLabelText(ptBR.documents.formContentLabel) as HTMLTextAreaElement).value,
      ).toBe("conteúdo do arquivo texto");
    });
    expect(extractPdfMock).not.toHaveBeenCalled();
    expect((screen.getByLabelText(ptBR.documents.formTitleLabel) as HTMLInputElement).value).toBe(
      "manual",
    );
  });

  it("bloqueia edição e submit durante a extração, preservando título e conteúdo digitados", async () => {
    let resolveExtract!: (value: { text: string; pages: number }) => void;
    extractPdfMock.mockReturnValue(
      new Promise<{ text: string; pages: number }>((resolve) => {
        resolveExtract = resolve;
      }),
    );

    renderPage();
    const title = (await screen.findByLabelText(ptBR.documents.formTitleLabel)) as HTMLInputElement;
    const content = screen.getByLabelText(ptBR.documents.formContentLabel) as HTMLTextAreaElement;
    fireEvent.change(title, { target: { value: "Título do engenheiro" } });
    fireEvent.change(content, { target: { value: "Conteúdo digitado antes da extração" } });

    const input = await fileInput();
    fireEvent.change(input, { target: { files: [makePdfFile("Primeiro.pdf")] } });
    await screen.findByRole("status");

    expect(title.disabled).toBe(true);
    expect(content.disabled).toBe(true);
    expect(input.disabled).toBe(true);

    fireEvent.submit(input.closest("form")!);
    expect(createMock).not.toHaveBeenCalled();

    fireEvent.change(input, { target: { files: [makePdfFile("Segundo.pdf")] } });
    expect(extractPdfMock).toHaveBeenCalledTimes(1);

    const extracted = "Texto extraído do primeiro PDF com conteúdo suficiente para indexação.";
    resolveExtract({ text: extracted, pages: 1 });
    await waitFor(() => {
      expect(content.value).toBe(extracted);
      expect(title.value).toBe("Título do engenheiro");
      expect(title.disabled).toBe(false);
      expect(content.disabled).toBe(false);
      expect(input.disabled).toBe(false);
    });
  });
});
