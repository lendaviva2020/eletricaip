/**
 * Análise de tendência (ISA-101): janela de tempo, zoom, cursor de leitura,
 * estatística e exportação. Puro e testado. Lacuna (tag sem valor naquele
 * instante) fica VAZIA — nunca é preenchida com zero ou com o valor atual.
 */
import { csvCell } from "@/lib/reports/csv-cell";
import type { ScadaTrendPoint } from "./types";

export const TREND_RANGES_MS = {
  "1m": 60_000,
  "5m": 5 * 60_000,
  "15m": 15 * 60_000,
  "1h": 60 * 60_000,
} as const;
export type TrendRange = keyof typeof TREND_RANGES_MS;

/** Campos do ponto que não são tags. */
const RESERVED = new Set(["timestamp", "totalFlow", "powerKw"]);

export interface TrendRow {
  timestamp: number;
  time: string;
  values: Record<string, number>;
}

function hhmmss(ts: number): string {
  const d = new Date(ts);
  return [d.getHours(), d.getMinutes(), d.getSeconds()]
    .map((n) => String(n).padStart(2, "0"))
    .join(":");
}

/** Pontos dentro da janela (contada a partir do mais recente). */
export function buildTrendRows(
  points: readonly ScadaTrendPoint[],
  penKeys: readonly string[],
  windowMs: number,
): TrendRow[] {
  const valid = points.filter((p) => p && Number.isFinite(p.timestamp));
  const newest = valid.reduce((m, p) => Math.max(m, p.timestamp), 0);
  const visible = newest > 0 ? valid.filter((p) => p.timestamp >= newest - windowMs) : valid;
  return visible.map((p) => {
    const values: Record<string, number> = {};
    for (const k of penKeys) {
      if (RESERVED.has(k)) continue;
      const v = p[k];
      if (typeof v === "number" && Number.isFinite(v)) values[k] = v;
    }
    return { timestamp: p.timestamp, time: hhmmss(p.timestamp), values };
  });
}

/** Recorte do zoom (índices inclusivos, saneados). */
export function sliceZoom(rows: readonly TrendRow[], start?: number, end?: number): TrendRow[] {
  if (rows.length === 0) return [];
  const s = Math.max(0, Math.min(rows.length - 1, start ?? 0));
  const e = Math.max(s, Math.min(rows.length - 1, end ?? rows.length - 1));
  return rows.slice(s, e + 1);
}

/** Linha mais próxima do instante do cursor. */
export function rowAtCursor(rows: readonly TrendRow[], timestamp: number): TrendRow | null {
  let best: TrendRow | null = null;
  for (const r of rows) {
    if (!best || Math.abs(r.timestamp - timestamp) < Math.abs(best.timestamp - timestamp)) best = r;
  }
  return best;
}

export interface PenStats {
  key: string;
  min: number | null;
  avg: number | null;
  max: number | null;
  stdDev: number | null;
  count: number;
}

/** Estatística só com amostras existentes (sem amostra = null, não zero). */
export function penStatistics(rows: readonly TrendRow[], key: string): PenStats {
  const values = rows.map((r) => r.values[key]).filter((v): v is number => v !== undefined);
  if (values.length === 0) return { key, min: null, avg: null, max: null, stdDev: null, count: 0 };
  const round = (n: number) => Math.round(n * 100) / 100;
  const avg = values.reduce((a, v) => a + v, 0) / values.length;
  const variance = values.reduce((a, v) => a + (v - avg) ** 2, 0) / values.length;
  return {
    key,
    min: round(Math.min(...values)),
    avg: round(avg),
    max: round(Math.max(...values)),
    stdDev: round(Math.sqrt(variance)),
    count: values.length,
  };
}

/** CSV (separador vírgula) protegido contra fórmula; lacuna = célula vazia. */
export function trendCsv(
  rows: readonly TrendRow[],
  pens: readonly { key: string; unit?: string }[],
): string {
  const header = [
    "timestamp_iso",
    "epoch_ms",
    ...pens.map((p) => (p.unit ? `${p.key} (${p.unit})` : p.key)),
  ]
    .map(csvCell)
    .join(",");
  const lines = rows.map((r) =>
    [
      csvCell(new Date(r.timestamp).toISOString()),
      String(r.timestamp),
      ...pens.map((p) => (r.values[p.key] === undefined ? "" : String(r.values[p.key]))),
    ].join(","),
  );
  return [header, ...lines].join("\n");
}

/** Rótulo de pena: unidade só quando existe (antes aparecia "()"). */
export function penLabel(name: string, unit?: string): string {
  return unit ? `${name} (${unit})` : name;
}
