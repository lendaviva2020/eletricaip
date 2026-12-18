/** Célula CSV sem injeção de fórmula (planilhas executam =, +, -, @). */
export function csvCell(v: unknown): string {
  let s = String(v ?? "");
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
}

export interface InvoiceCsvRow {
  readonly id?: string | null;
  readonly created_at?: string | null;
  readonly amount?: number | null;
  readonly currency?: string | null;
  readonly status?: string | null;
}

/** CSV das faturas exibidas (valor em unidades da moeda, data ISO). */
export function buildInvoicesCsv(rows: readonly InvoiceCsvRow[]): string {
  const header = ["fatura", "data", "moeda", "valor", "status"].map(csvCell).join(";");
  const lines = rows.map((r) => {
    const amount =
      typeof r.amount === "number" && Number.isFinite(r.amount) ? (r.amount / 100).toFixed(2) : "";
    const date = r.created_at ? new Date(r.created_at) : null;
    return [
      r.id ?? "",
      date && !Number.isNaN(date.getTime()) ? date.toISOString().slice(0, 10) : "",
      (r.currency ?? "BRL").toUpperCase(),
      amount,
      r.status ?? "",
    ]
      .map(csvCell)
      .join(";");
  });
  return [header, ...lines].join("\r\n");
}
