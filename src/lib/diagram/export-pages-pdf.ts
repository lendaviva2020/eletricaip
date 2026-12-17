// PDF das folhas de desenho: uma página por folha (unifilar e multifilar),
// com moldura, zonas, carimbo e referências cruzadas, em cores de impressão
// (fundo branco, traço escuro). Cada folha é o MESMO SVG da exportação vetorial,
// rasterizado no navegador em alta resolução.
import type { DiagramDoc, DrawingFormat, SheetKind } from "./schema";
import { diagramToSvg } from "./export-svg";
import { analyzeNetwork, type NetworkReport } from "./connection/network-calculation";
import { DRAWING_FORMATS, drawingSetupOf, listPages } from "./pages";

export interface SheetPageRef {
  sheet: SheetKind;
  pageId: string;
  number: number;
  title: string;
}

/** Folhas com conteúdo, em ordem: unifilar e depois multifilar, cada uma por número. */
export function collectDrawingPages(doc: DiagramDoc): SheetPageRef[] {
  const out: SheetPageRef[] = [];
  for (const sheet of ["unifilar", "multifilar"] as const) {
    const used = new Set(
      Object.values(doc.nodes)
        .filter((n) => n.sheet === sheet)
        .map((n) => n.page ?? "p1"),
    );
    if (used.size === 0) continue;
    for (const p of listPages(doc, sheet)) {
      if (!used.has(p.id)) continue;
      out.push({ sheet, pageId: p.id, number: p.number, title: p.title });
    }
  }
  return out;
}

/** Cores da tela escura → cores de impressão. Só cores conhecidas da exportação. */
const PRINT_COLORS: Record<string, string> = {
  "#0b0f17": "#ffffff",
  "#0b1220": "#ffffff",
  "#131b2c": "#ffffff",
  "#0f172a": "#ffffff",
  "#1e293b": "#ffffff",
  "#f8fafc": "#111827",
  "#e2e8f0": "#111827",
  "#94a3b8": "#4b5563",
  "#64748b": "#374151",
  "#334155": "#6b7280",
  "#38bdf8": "#0c4a6e",
  "#f97316": "#c2410c",
};

/** SVG da exportação em cores de impressão, sem a grade de pontos do fundo. */
export function toPrintPalette(svg: string): string {
  const noGrid = svg.replace(/<rect[^>]*fill="url\(#grid\)"[^>]*\/>/g, "");
  return noGrid.replace(/#[0-9a-fA-F]{6}\b/g, (c) => PRINT_COLORS[c.toLowerCase()] ?? c);
}

/** Lê largura/altura do SVG gerado (viewBox). */
export function svgSize(svg: string): { width: number; height: number } {
  const m = /viewBox="([-\d.]+) ([-\d.]+) ([\d.]+) ([\d.]+)"/.exec(svg);
  if (!m) return { width: 800, height: 600 };
  return { width: Number(m[3]), height: Number(m[4]) };
}

/** Escala da rasterização: lado maior ≈ 4200 px (≈ 250 dpi numa A3), limitada para não estourar memória. */
export function rasterScale(size: { width: number; height: number }): number {
  const longest = Math.max(size.width, size.height, 1);
  return Math.max(1, Math.min(4, 4200 / longest));
}

async function svgToPng(svg: string): Promise<{ dataUrl: string; width: number; height: number }> {
  const size = svgSize(svg);
  const scale = rasterScale(size);
  const blob = new Blob([svg], { type: "image/svg+xml;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.decoding = "async";
    const loaded = new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error("Não foi possível desenhar a folha para o PDF."));
    });
    img.src = url;
    await loaded;
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(size.width * scale);
    canvas.height = Math.round(size.height * scale);
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Navegador sem suporte a desenho em canvas 2D.");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return { dataUrl: canvas.toDataURL("image/png"), width: canvas.width, height: canvas.height };
  } finally {
    URL.revokeObjectURL(url);
  }
}

const PDF_FORMAT: Record<DrawingFormat, "a4" | "a3" | "a2" | "a1"> = {
  A4: "a4",
  A3: "a3",
  A2: "a2",
  A1: "a1",
};

/**
 * Gera e baixa o PDF com todas as folhas. Devolve o número de folhas.
 * Lança erro com mensagem legível quando não há folha com conteúdo.
 */
export interface DrawingPdfOptions {
  /** Etiqueta de curto (Ik3 máx./Ik1 mín.) em cada barramento/CCM do unifilar. Padrão: sim. */
  shortCircuit?: boolean;
}

/** SVG de impressão de uma folha (o mesmo usado no PDF). PURO; exportado para teste. */
export function drawingPageSvg(
  doc: DiagramDoc,
  page: Pick<SheetPageRef, "sheet" | "pageId">,
  network?: NetworkReport,
): string {
  return toPrintPalette(
    diagramToSvg(doc, page.sheet, page.pageId, {
      // O cálculo de rede é do unifilar; o multifilar tem outros nós.
      shortCircuit: page.sheet === "unifilar" ? network : undefined,
    }),
  );
}

export async function exportDrawingPagesPdf(
  doc: DiagramDoc,
  filename: string,
  options: DrawingPdfOptions = {},
): Promise<number> {
  const pages = collectDrawingPages(doc);
  if (pages.length === 0) throw new Error("Não há folhas com equipamentos para exportar.");
  const { default: JsPDF } = await import("jspdf");
  const format = drawingSetupOf(doc).format;
  const { widthMm, heightMm } = DRAWING_FORMATS[format];
  const pdf = new JsPDF({ orientation: "landscape", unit: "mm", format: PDF_FORMAT[format] });
  pdf.setProperties({ title: doc.metadata.title || "Projeto" });
  const network = options.shortCircuit === false ? undefined : analyzeNetwork(doc);

  for (let i = 0; i < pages.length; i++) {
    const p = pages[i];
    if (i > 0) pdf.addPage(PDF_FORMAT[format], "landscape");
    const svg = drawingPageSvg(doc, p, network);
    const png = await svgToPng(svg);
    // Encaixa preservando a proporção (o conteúdo pode passar da moldura).
    const k = Math.min(widthMm / png.width, heightMm / png.height);
    const w = png.width * k;
    const h = png.height * k;
    pdf.addImage(
      png.dataUrl,
      "PNG",
      (widthMm - w) / 2,
      (heightMm - h) / 2,
      w,
      h,
      undefined,
      "FAST",
    );
  }
  pdf.save(filename.endsWith(".pdf") ? filename : `${filename}.pdf`);
  return pages.length;
}
