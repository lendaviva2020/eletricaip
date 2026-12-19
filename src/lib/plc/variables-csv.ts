/**
 * Importação/exportação da tabela de variáveis do CLP em CSV (separador `;`,
 * padrão de planilha em pt-BR; `,` também é aceito na importação). Puro.
 *
 * Exportação: toda célula de texto passa por proteção contra injeção de
 * fórmula. Importação: limite de tamanho/linhas, cada linha validada por Zod;
 * linha inválida vira erro com número da linha (nunca é "corrigida").
 */
import { z } from "zod";
import { sanitizeSpreadsheetFormulaString } from "@/lib/security/safe-xlsx";
import { ADDRESS_TYPES, type PlcVariable, type VariableUsage } from "./types";
import { parseInitialValue } from "./validation";

export const CSV_HEADER = [
  "nome",
  "endereco",
  "tipo",
  "uso",
  "valor_inicial",
  "retentivo",
  "comentario",
] as const;

export const MAX_CSV_BYTES = 1_000_000;
export const MAX_CSV_ROWS = 5000;

const USAGE_TO_CSV: Record<VariableUsage, string> = {
  input: "entrada",
  output: "saida",
  memory: "memoria",
};

function csvCell(value: string): string {
  const safe = sanitizeSpreadsheetFormulaString(value);
  return /[;",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export function variablesToCsv(vars: PlcVariable[]): string {
  const lines = [CSV_HEADER.join(";")];
  for (const v of vars) {
    lines.push(
      [
        v.name,
        v.address ?? "",
        v.type,
        v.usage ? USAGE_TO_CSV[v.usage] : "",
        v.initialValue === undefined || v.initialValue === null ? "" : String(v.initialValue),
        v.retentive ? "sim" : "nao",
        v.comment ?? "",
      ]
        .map((c) => csvCell(c))
        .join(";"),
    );
  }
  // BOM para o Excel abrir em UTF-8.
  return `\uFEFF${lines.join("\r\n")}\r\n`;
}

/** Divide o CSV respeitando aspas. */
function parseCsvRows(text: string, sep: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else cell += ch;
      continue;
    }
    if (ch === '"') quoted = true;
    else if (ch === sep) {
      row.push(cell);
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += ch;
  }
  if (cell !== "" || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim() !== ""));
}

const stripLeadingQuote = (s: string) => (s.startsWith("'") ? s.slice(1) : s);

const RowSchema = z.object({
  nome: z.string().trim().min(1, "nome vazio").max(128, "nome com mais de 128 caracteres"),
  endereco: z.string().trim().max(32, "endereço muito longo"),
  tipo: z
    .string()
    .trim()
    .transform((s) => s.toUpperCase())
    .pipe(z.enum(ADDRESS_TYPES as [PlcVariable["type"], ...PlcVariable["type"][]])),
  uso: z
    .string()
    .trim()
    .transform((s) =>
      s
        .toLowerCase()
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, ""),
    )
    .pipe(z.enum(["", "entrada", "saida", "memoria", "input", "output", "memory"])),
  valor_inicial: z.string().max(254),
  retentivo: z
    .string()
    .trim()
    .transform((s) => s.toLowerCase())
    .pipe(z.enum(["", "sim", "nao", "não", "true", "false", "1", "0", "s", "n"])),
  comentario: z.string().max(500, "comentário com mais de 500 caracteres"),
});

export interface CsvImportRow {
  name: string;
  address: string;
  type: PlcVariable["type"];
  usage?: VariableUsage;
  initialValue?: PlcVariable["initialValue"];
  retentive: boolean;
  comment: string;
}

export interface CsvImportResult {
  rows: CsvImportRow[];
  errors: string[];
}

export function parseVariablesCsv(text: string): CsvImportResult {
  if (text.length > MAX_CSV_BYTES) {
    return { rows: [], errors: ["Arquivo maior que 1 MB."] };
  }
  const clean = text
    .replace(/^\uFEFF/, "")
    .split(String.fromCharCode(0))
    .join("");
  const firstLine = clean.split(/\r?\n/, 1)[0] ?? "";
  const sep = firstLine.includes(";") ? ";" : ",";
  const raw = parseCsvRows(clean, sep);
  if (raw.length === 0) return { rows: [], errors: ["Arquivo vazio."] };
  const header = raw[0].map((h) =>
    h
      .trim()
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/\s+/g, "_"),
  );
  const idx = Object.fromEntries(CSV_HEADER.map((h) => [h, header.indexOf(h)])) as Record<
    (typeof CSV_HEADER)[number],
    number
  >;
  if (idx.nome < 0 || idx.tipo < 0) {
    return {
      rows: [],
      errors: [
        `Cabeçalho deve conter ao menos "nome" e "tipo" (esperado: ${CSV_HEADER.join(";")}).`,
      ],
    };
  }
  const body = raw.slice(1);
  if (body.length > MAX_CSV_ROWS) {
    return { rows: [], errors: [`Mais de ${MAX_CSV_ROWS} linhas.`] };
  }
  const rows: CsvImportRow[] = [];
  const errors: string[] = [];
  body.forEach((cells, i) => {
    const line = i + 2;
    const get = (k: (typeof CSV_HEADER)[number]) =>
      idx[k] >= 0 ? stripLeadingQuote(cells[idx[k]] ?? "") : "";
    const parsed = RowSchema.safeParse({
      nome: get("nome"),
      endereco: get("endereco"),
      tipo: get("tipo"),
      uso: get("uso"),
      valor_inicial: get("valor_inicial"),
      retentivo: get("retentivo"),
      comentario: get("comentario"),
    });
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      errors.push(
        `Linha ${line}: ${String(issue?.path[0] ?? "")} — ${issue?.message ?? "inválida"}.`,
      );
      return;
    }
    const d = parsed.data;
    const init = parseInitialValue(d.tipo, d.valor_inicial);
    if (!init.ok) {
      errors.push(`Linha ${line}: valor_inicial — ${init.message}.`);
      return;
    }
    const usage: VariableUsage | undefined =
      d.uso === "entrada" || d.uso === "input"
        ? "input"
        : d.uso === "saida" || d.uso === "output"
          ? "output"
          : d.uso === "memoria" || d.uso === "memory"
            ? "memory"
            : undefined;
    rows.push({
      name: d.nome,
      address: d.endereco.toUpperCase(),
      type: d.tipo,
      usage,
      initialValue: init.value,
      retentive: ["sim", "true", "1", "s"].includes(d.retentivo),
      comment: d.comentario.trim(),
    });
  });
  return { rows, errors };
}

/**
 * Mescla as linhas importadas nas variáveis existentes: mesmo nome (sem
 * diferenciar maiúsculas) atualiza; nome novo cria com `newId()`.
 */
export function mergeImportedVariables(
  existing: PlcVariable[],
  rows: CsvImportRow[],
  newId: () => string,
): { variables: PlcVariable[]; created: number; updated: number } {
  const byName = new Map(existing.map((v) => [v.name.toUpperCase(), v]));
  const next = [...existing];
  let created = 0;
  let updated = 0;
  for (const r of rows) {
    const prev = byName.get(r.name.toUpperCase());
    const data: Omit<PlcVariable, "id"> = {
      name: r.name,
      address: r.address,
      type: r.type,
      initialValue: r.initialValue,
      comment: r.comment,
      retentive: r.retentive,
      ...(r.usage ? { usage: r.usage } : {}),
    };
    if (prev) {
      const i = next.findIndex((v) => v.id === prev.id);
      next[i] = { id: prev.id, ...data };
      byName.set(r.name.toUpperCase(), next[i]);
      updated++;
    } else {
      const v: PlcVariable = { id: newId(), ...data };
      next.push(v);
      byName.set(r.name.toUpperCase(), v);
      created++;
    }
  }
  return { variables: next, created, updated };
}
