// Relatório PDF de um estudo elétrico (jsPDF). O conteúdo é montado por uma
// função pura (`studyReportSections`) e só depois desenhado, para ser testável.
// O relatório é INDICATIVO: apoio de engenharia, não laudo (NR-10, Termos §10).
import jsPDF from "jspdf";
import { studyResultRows, type ComputedStudy } from "./electrical-study-compute";

export interface StudyReportInput {
  /** Ex.: "Curto-circuito (IEC 60909) — T1". */
  title: string;
  computed: Pick<ComputedStudy, "standard" | "results" | "warnings">;
  /** Entradas usadas, [campo, valor]. */
  inputs: Array<[string, string]>;
  /** Campos obrigatórios ainda sem valor (pendências). */
  pending: string[];
  /** Premissas/observações da origem dos dados (ex.: lidos do unifilar). */
  notes: string[];
  projectName?: string;
  /** Data de emissão (ISO). Padrão: agora. */
  issuedAt?: string;
}

export interface StudyReportSection {
  heading: string;
  /** Linhas de tabela [rótulo, valor] ou itens de lista (valor vazio). */
  rows: Array<[string, string]>;
  kind: "table" | "list";
}

export const STUDY_PDF_DISCLAIMER =
  "Resultado INDICATIVO — apoio de engenharia calculado por modelo normativo simplificado. Não substitui projeto executivo, estudo de proteção completo nem laudo de profissional legalmente habilitado (NR-10).";

/** Troca caracteres fora do conjunto das fontes padrão do PDF (WinAnsi). */
export function pdfSafeText(s: string): string {
  return (
    s
      .replace(/″/g, '"')
      .replace(/′/g, "'")
      .replace(/Ω/g, " ohm")
      .replace(/√/g, "raiz")
      .replace(/κ/g, "kappa")
      .replace(/Δ/g, "Delta ")
      .replace(/≤/g, "<=")
      .replace(/≥/g, ">=")
      .replace(/[–—]/g, "-")
      .replace(/…/g, "...")
      .replace(/[“”]/g, '"')
      .replace(/[‘’]/g, "'")
      // eslint-disable-next-line no-control-regex
      .replace(/[^\u0009\u000A\u000D\u0020-\u007E\u00A0-\u00FF]/g, "?")
  );
}

export function studyReportSections(input: StudyReportInput): StudyReportSection[] {
  const sections: StudyReportSection[] = [
    {
      heading: "Dados de entrada",
      rows: input.inputs.length ? input.inputs : [["(nenhum dado informado)", ""]],
      kind: "table",
    },
  ];
  const results = studyResultRows(input.computed.results);
  sections.push({
    heading: "Resultados",
    rows: results.length ? results : [["(sem resultado calculado)", ""]],
    kind: "table",
  });
  sections.push({
    heading: "Pendências",
    rows: input.pending.length
      ? input.pending.map((p): [string, string] => [`Falta informar: ${p}`, ""])
      : [["Nenhuma pendência de dado obrigatório.", ""]],
    kind: "list",
  });
  const premises = [...input.notes, ...input.computed.warnings];
  sections.push({
    heading: "Premissas e avisos",
    rows: premises.length
      ? premises.map((p): [string, string] => [p, ""])
      : [["Nenhuma premissa adicional registrada.", ""]],
    kind: "list",
  });
  return sections;
}

/** Monta o PDF (A4, retrato). */
export function buildStudyPdf(input: StudyReportInput): jsPDF {
  const doc = new jsPDF({ unit: "mm", format: "a4" });
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const margin = 15;
  const width = pageW - 2 * margin;
  let y = margin;

  const ensure = (h: number) => {
    if (y + h > pageH - margin - 8) {
      doc.addPage();
      y = margin;
    }
  };
  const write = (text: string, size: number, style: "normal" | "bold", w = width, x = margin) => {
    doc.setFont("helvetica", style);
    doc.setFontSize(size);
    const lines = doc.splitTextToSize(pdfSafeText(text), w) as string[];
    const h = lines.length * size * 0.42;
    return { lines, h, draw: () => doc.text(lines, x, y + size * 0.35) };
  };

  // Faixa de aviso "INDICATIVO" no topo.
  doc.setFillColor(254, 243, 199);
  const banner = write(STUDY_PDF_DISCLAIMER, 8, "bold", width - 4, margin + 2);
  doc.rect(margin, y, width, banner.h + 4, "F");
  y += 2;
  doc.setTextColor(120, 53, 15);
  banner.draw();
  doc.setTextColor(0, 0, 0);
  y += banner.h + 6;

  const title = write(input.title, 14, "bold");
  title.draw();
  y += title.h + 2;
  const meta = [
    `Norma: ${input.computed.standard}`,
    input.projectName ? `Projeto: ${input.projectName}` : "",
    `Emitido em: ${new Date(input.issuedAt ?? Date.now()).toLocaleString("pt-BR")}`,
  ]
    .filter(Boolean)
    .join("  ·  ");
  const m = write(meta, 9, "normal");
  m.draw();
  y += m.h + 4;

  for (const section of studyReportSections(input)) {
    ensure(12);
    const h = write(section.heading, 11, "bold");
    h.draw();
    y += h.h + 1.5;
    doc.setDrawColor(200, 200, 200);
    doc.line(margin, y, margin + width, y);
    y += 2;
    for (const [label, value] of section.rows) {
      if (section.kind === "list" || !value) {
        const it = write(`• ${label}`, 9, "normal");
        ensure(it.h + 1);
        it.draw();
        y += it.h + 1;
        continue;
      }
      const l = write(label, 9, "normal", width * 0.5 - 2);
      const v = write(value, 9, "bold", width * 0.5, margin + width * 0.5);
      const rowH = Math.max(l.h, v.h);
      ensure(rowH + 1);
      l.draw();
      v.draw();
      y += rowH + 1.5;
    }
    y += 3;
  }

  const total = doc.getNumberOfPages();
  for (let i = 1; i <= total; i++) {
    doc.setPage(i);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7);
    doc.setTextColor(110, 110, 110);
    doc.text(
      pdfSafeText(`ElétricAi · estudo indicativo · página ${i} de ${total}`),
      margin,
      pageH - 8,
    );
    doc.setTextColor(0, 0, 0);
  }
  return doc;
}

export function studyPdfFileName(kind: string): string {
  return `estudo-${kind.replace(/[^A-Za-z0-9_-]/g, "_")}.pdf`;
}

export function downloadStudyPdf(kind: string, input: StudyReportInput): void {
  buildStudyPdf(input).save(studyPdfFileName(kind));
}
