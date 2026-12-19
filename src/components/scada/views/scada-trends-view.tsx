// SCADA SUPERVISÓRIO — Tendências (ISA-101)
// Multi-penas com janela, zoom (barra inferior), cursor de leitura fixo,
// congelar a tela, estatística e exportação CSV do trecho visível.
// Os pontos são os valores PUBLICADOS na sessão (sinais digitais como 0/1).

import { useMemo, useState } from "react";
import {
  ResponsiveContainer,
  LineChart,
  Line,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
  Brush,
  ReferenceLine,
} from "recharts";
import { ChartLineUp, DownloadSimple, Pause, Play, Crosshair, X } from "@phosphor-icons/react";
import { useScadaStore } from "@/lib/scada/scada-store";
import type { ScadaTrendPoint } from "@/lib/scada/types";
import {
  TREND_RANGES_MS,
  buildTrendRows,
  penLabel,
  penStatistics,
  rowAtCursor,
  sliceZoom,
  trendCsv,
  type TrendRange,
} from "@/lib/scada/trend-analysis";
import { cn } from "@/lib/utils";
import { toast } from "sonner";

interface PenConfig {
  key: string;
  unit: string;
  color: string;
  enabled: boolean;
  digital: boolean;
}

const PALETTE = [
  "#06b6d4",
  "#f59e0b",
  "#10b981",
  "#ec4899",
  "#8b5cf6",
  "#3b82f6",
  "#ef4444",
  "#14b8a6",
];

/** Duração de cada período selecionável do gráfico. */
export const TIME_RANGE_MS = TREND_RANGES_MS;

const fmt = (v: number | null) => (v === null ? "—" : v.toLocaleString("pt-BR"));

export function ScadaTrendsView() {
  const liveHistory = useScadaStore((s) => s.trendHistory);
  const tags = useScadaStore((s) => s.tags);
  const [timeRange, setTimeRange] = useState<TrendRange>("5m");
  const [frozen, setFrozen] = useState<ScadaTrendPoint[] | null>(null);
  const [zoom, setZoom] = useState<{ start?: number; end?: number }>({});
  const [cursorTs, setCursorTs] = useState<number | null>(null);
  const [penOverrides, setPenOverrides] = useState<Record<string, boolean>>({});

  const history = frozen ?? liveHistory;

  // Penas = tags do projeto (nada inventado). Os 6 primeiros começam ligados.
  const pens = useMemo<PenConfig[]>(() => {
    const seen = new Set<string>();
    const out: PenConfig[] = [];
    Object.values(tags || {}).forEach((tag) => {
      if (!tag || seen.has(tag.name)) return;
      if (tag.dataType === "STRING" || tag.dataType === "TIME") return;
      seen.add(tag.name);
      const idx = out.length;
      out.push({
        key: tag.name,
        unit: tag.unit || "",
        color: PALETTE[idx % PALETTE.length],
        enabled: penOverrides[tag.name] ?? idx < 6,
        digital: tag.dataType === "BOOL",
      });
    });
    return out;
  }, [tags, penOverrides]);

  const enabledPens = pens.filter((p) => p.enabled);

  const rows = useMemo(
    () =>
      buildTrendRows(
        history,
        pens.map((p) => p.key),
        TREND_RANGES_MS[timeRange],
      ),
    [history, pens, timeRange],
  );
  const chartData = useMemo(
    () => rows.map((r) => ({ time: r.time, timestamp: r.timestamp, ...r.values })),
    [rows],
  );
  const zoomed = useMemo(() => sliceZoom(rows, zoom.start, zoom.end), [rows, zoom]);
  const cursorRow = cursorTs === null ? null : rowAtCursor(zoomed, cursorTs);
  const stats = enabledPens.map((p) => ({ pen: p, ...penStatistics(zoomed, p.key) }));

  const togglePen = (key: string, current: boolean) =>
    setPenOverrides((prev) => ({ ...prev, [key]: !current }));

  const resetZoom = () => setZoom({});

  const handleExportCsv = () => {
    if (enabledPens.length === 0) {
      toast.error("Ligue ao menos uma pena para exportar.");
      return;
    }
    if (zoomed.length === 0) {
      toast.error("Ainda não há pontos neste período.");
      return;
    }
    const csv = trendCsv(
      zoomed,
      enabledPens.map((p) => ({ key: p.key, unit: p.unit })),
    );
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `tendencia_${new Date().toISOString().replace(/[:.]/g, "-")}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    toast.success(`${zoomed.length} pontos exportados (trecho visível).`);
  };

  return (
    <div
      className="flex-1 flex flex-col p-3 sm:p-4 overflow-y-auto min-h-0 bg-[#080b11] text-zinc-200 space-y-3"
      data-testid="scada-trends-view"
    >
      <div className="bg-zinc-950/80 border border-zinc-800 rounded-lg p-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 min-w-0">
          <ChartLineUp className="w-5 h-5 text-blue-400 shrink-0" />
          <div className="min-w-0">
            <h2 className="text-sm font-mono font-bold uppercase text-white">Tendências</h2>
            <p className="text-[11px] text-zinc-400 font-mono">
              Valores publicados nesta sessão, um ponto por ciclo de atualização. Sinal digital
              aparece como 0/1.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-0.5 bg-zinc-900 border border-zinc-800 p-0.5 rounded text-xs font-mono">
            {(Object.keys(TREND_RANGES_MS) as TrendRange[]).map((r) => (
              <button
                key={r}
                onClick={() => {
                  setTimeRange(r);
                  resetZoom();
                }}
                className={cn(
                  "min-w-9 h-8 px-2 rounded font-semibold transition-colors",
                  timeRange === r ? "bg-blue-600 text-white" : "text-zinc-400 hover:text-zinc-200",
                )}
                data-testid={`trend-range-${r}`}
              >
                {r}
              </button>
            ))}
          </div>
          <button
            onClick={() => setFrozen((f) => (f ? null : [...liveHistory]))}
            className={cn(
              "flex items-center gap-1.5 h-8 px-3 rounded-md font-mono text-xs border",
              frozen
                ? "border-amber-500/60 text-amber-300 bg-amber-500/10"
                : "border-zinc-800 text-zinc-300 hover:bg-zinc-800",
            )}
            data-testid="trend-freeze"
          >
            {frozen ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
            {frozen ? "Voltar ao vivo" : "Congelar"}
          </button>
          <button
            onClick={handleExportCsv}
            className="flex items-center gap-1.5 h-8 px-3 rounded-md bg-zinc-800 hover:bg-zinc-700 text-zinc-200 font-mono text-xs"
            data-testid="trend-export"
          >
            <DownloadSimple className="w-3.5 h-3.5" /> CSV
          </button>
        </div>
      </div>

      <div className="bg-zinc-950/80 border border-zinc-800 rounded-lg p-2.5 flex flex-wrap items-center gap-2">
        <span className="text-[10px] font-mono uppercase text-zinc-400 font-bold tracking-wider mr-1">
          Penas:
        </span>
        {pens.length === 0 && (
          <span className="text-xs text-zinc-500" data-testid="trend-no-pens">
            Nenhuma tag no projeto ainda. Tags aparecem quando o CCM, um script ou um driver
            publicam valores.
          </span>
        )}
        {pens.map((pen) => (
          <button
            key={pen.key}
            onClick={() => togglePen(pen.key, pen.enabled)}
            aria-pressed={pen.enabled}
            className={cn(
              "flex items-center gap-2 min-h-8 px-2.5 rounded text-xs font-mono font-medium transition-colors border",
              pen.enabled
                ? "bg-zinc-900 border-zinc-700 text-white"
                : "bg-zinc-950/40 border-zinc-900 text-zinc-500",
            )}
          >
            <span
              className="w-2.5 h-2.5 rounded-full"
              style={{ backgroundColor: pen.enabled ? pen.color : "#4b5563" }}
            />
            <span>{penLabel(pen.key, pen.unit)}</span>
            {pen.digital && <span className="text-[9px] text-zinc-500">0/1</span>}
          </button>
        ))}
      </div>

      <div className="bg-zinc-950/80 border border-zinc-800 rounded-lg p-3 flex flex-col">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-2 text-[11px] font-mono text-zinc-400">
          <span className="flex items-center gap-1.5">
            <Crosshair className="w-3.5 h-3.5" />
            Toque/clique no gráfico para fixar o cursor de leitura. Arraste a barra inferior para
            aproximar.
          </span>
          {(zoom.start !== undefined || zoom.end !== undefined) && (
            <button
              onClick={resetZoom}
              className="h-7 px-2 rounded border border-zinc-700 hover:bg-zinc-800 text-zinc-200"
              data-testid="trend-reset-zoom"
            >
              Ver período inteiro
            </button>
          )}
        </div>
        <div className="h-[300px] sm:h-[360px]" data-testid="trend-chart">
          {chartData.length === 0 ? (
            <div className="h-full grid place-items-center text-xs text-zinc-500 font-mono text-center px-4">
              Sem pontos ainda. A tendência começa a ser gravada quando o supervisório está aberto.
            </div>
          ) : (
            <ResponsiveContainer width="100%" height="100%">
              <LineChart
                data={chartData}
                margin={{ top: 10, right: 16, left: 0, bottom: 0 }}
                onClick={(state) => {
                  const idx = state?.activeTooltipIndex;
                  const i = typeof idx === "number" ? idx : Number(idx);
                  const row = Number.isFinite(i) ? chartData[i] : undefined;
                  if (row) setCursorTs(row.timestamp);
                }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#1f2937" vertical={false} />
                <XAxis
                  dataKey="time"
                  stroke="#64748b"
                  fontSize={10}
                  tickLine={false}
                  fontFamily="monospace"
                  minTickGap={24}
                />
                <YAxis
                  stroke="#64748b"
                  fontSize={10}
                  tickLine={false}
                  fontFamily="monospace"
                  domain={["auto", "auto"]}
                  width={44}
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: "#090d16",
                    borderColor: "#334155",
                    fontSize: "11px",
                    fontFamily: "monospace",
                    borderRadius: "6px",
                  }}
                />
                {cursorRow && (
                  <ReferenceLine x={cursorRow.time} stroke="#e4e4e7" strokeDasharray="4 2" />
                )}
                {enabledPens.map((pen) => (
                  <Line
                    key={pen.key}
                    type={pen.digital ? "stepAfter" : "monotone"}
                    dataKey={pen.key}
                    name={penLabel(pen.key, pen.unit)}
                    stroke={pen.color}
                    strokeWidth={2}
                    dot={false}
                    connectNulls={false}
                    isAnimationActive={false}
                  />
                ))}
                {chartData.length > 2 && (
                  <Brush
                    dataKey="time"
                    height={22}
                    stroke="#3b82f6"
                    fill="#0b1220"
                    travellerWidth={10}
                    startIndex={zoom.start}
                    endIndex={zoom.end}
                    onChange={(r) => setZoom({ start: r.startIndex, end: r.endIndex })}
                  />
                )}
              </LineChart>
            </ResponsiveContainer>
          )}
        </div>
      </div>

      {cursorRow && (
        <div
          className="bg-zinc-950/80 border border-zinc-700 rounded-lg p-3 text-xs font-mono"
          data-testid="trend-cursor"
        >
          <div className="flex items-center justify-between mb-2">
            <span className="text-white font-bold">Cursor em {cursorRow.time}</span>
            <button
              onClick={() => setCursorTs(null)}
              className="h-8 w-8 grid place-items-center rounded hover:bg-zinc-800"
              aria-label="Remover cursor"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-1.5">
            {enabledPens.map((p) => (
              <div key={p.key} className="flex items-center gap-2">
                <span className="w-2 h-2 rounded-full" style={{ backgroundColor: p.color }} />
                <span className="text-zinc-400 truncate">{p.key}</span>
                <span className="ml-auto text-white">
                  {cursorRow.values[p.key] === undefined
                    ? "sem amostra"
                    : `${cursorRow.values[p.key].toLocaleString("pt-BR")}${p.unit ? ` ${p.unit}` : ""}`}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="bg-zinc-950/80 border border-zinc-800 rounded-lg p-3">
        <h3 className="text-xs font-mono font-bold uppercase text-zinc-400 tracking-wider mb-2">
          Estatística do trecho visível ({zoomed.length} pontos)
        </h3>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs font-mono">
            <thead>
              <tr className="border-b border-zinc-800 text-[10px] text-zinc-500 uppercase">
                <th className="py-1 px-3">Variável</th>
                <th className="py-1 px-3">Mín.</th>
                <th className="py-1 px-3">Média</th>
                <th className="py-1 px-3">Máx.</th>
                <th className="py-1 px-3">Desvio</th>
                <th className="py-1 px-3">Amostras</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-800/60 text-[11px]">
              {stats.map((st) => (
                <tr key={st.key}>
                  <td className="py-1.5 px-3 font-semibold text-white">
                    <span className="inline-flex items-center gap-2">
                      <span
                        className="w-2 h-2 rounded-full"
                        style={{ backgroundColor: st.pen.color }}
                      />
                      {penLabel(st.key, st.pen.unit)}
                    </span>
                  </td>
                  <td className="py-1.5 px-3 text-cyan-400">{fmt(st.min)}</td>
                  <td className="py-1.5 px-3 text-cyan-400 font-bold">{fmt(st.avg)}</td>
                  <td className="py-1.5 px-3 text-cyan-400">{fmt(st.max)}</td>
                  <td className="py-1.5 px-3 text-zinc-400">{fmt(st.stdDev)}</td>
                  <td className="py-1.5 px-3 text-zinc-400">{st.count}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
