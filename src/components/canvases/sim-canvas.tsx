// Modo Simulação — motores do UNIFILAR (motor de proteção determinístico),
// osciloscópio de tags do projeto, cenários de teste, ponte Unifilar→Ladder e
// estudos elétricos. Nada aqui comanda equipamento real (regra 21): é tudo
// simulação local, com o aviso obrigatório no topo.
import { useEffect, useMemo, useState } from "react";
import { Area, AreaChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import {
  ArrowsClockwise,
  Pause,
  Play,
  Pulse,
  Stop,
  Table,
  Warning,
  Power,
  ArrowCounterClockwise,
  Check,
} from "@phosphor-icons/react";
import { useProjectStore } from "@/lib/project-store";
import { useEditorStore } from "@/lib/editor/store";
import { useDiagramStore } from "@/lib/diagram/store";
import { WatchTable } from "@/components/simulation/watch-table";
import { UnifilarLadderBridgePanel } from "@/components/simulation/unifilar-ladder-bridge-panel";
import { TestScenariosPanel } from "@/components/simulation/test-scenarios-panel";
import { ElectricalStudyPanel } from "@/components/simulation/electrical-study-panel";
import { useRuntimeStore, useUnifiedProjectStore } from "@/lib/model";
import { useMotorControlStore, isFaultUnacknowledged } from "@/lib/simulation/motor-control-store";
import { useSafetyStore } from "@/lib/simulation/safety-core";
import { systemLineVoltage } from "@/lib/diagram/connection/cable-sizing";
import { cn } from "@/lib/utils";
import { isDocumentHidden } from "@/lib/utils/visibility";

/** Aviso obrigatório de simulação (AGENTS.md §11.1.4). */
export const SIMULATION_BANNER_TEXT =
  "MODO SIMULAÇÃO — DADOS ILUSTRATIVOS, NÃO ORIGINADOS DE EQUIPAMENTO FÍSICO.";

const SAMPLE_MS = 250;
const MAX_SCOPE_TAGS = 4;
const SERIES_COLORS = [
  "oklch(0.78 0.17 200)",
  "oklch(0.66 0.22 25)",
  "oklch(0.72 0.16 250)",
  "oklch(0.80 0.17 85)",
];

type Sample = { t: number } & Record<string, number | null>;

const RUN_STATE_LABEL: Record<string, string> = {
  STOPPED: "Parado",
  STARTING: "Partindo",
  RUNNING: "Ligado",
  STOPPING: "Parando",
  TRIPPED: "Desarmado",
};

/** Id seguro para `url(#…)` (o rótulo pode ter espaço/parênteses). */
export function chartGradientId(key: string): string {
  return `sim-grad-${key.replace(/[^A-Za-z0-9_-]/g, "_")}`;
}

/** Valores numéricos/booleanos atuais das tags do projeto (canônico + Ladder + SCADA). */
function readProjectTagValues(): Record<string, number> {
  const out: Record<string, number> = {};
  const add = (name: string, v: unknown) => {
    if (typeof v === "number" && Number.isFinite(v)) out[name] = v;
    else if (typeof v === "boolean") out[name] = v ? 1 : 0;
  };
  const unified = useUnifiedProjectStore.getState().doc;
  const live = useRuntimeStore.getState().tagValuesById;
  for (const tag of Object.values(unified.engineering.tags)) {
    if (live[tag.id] !== undefined) add(tag.name, live[tag.id]);
  }
  for (const t of Object.values(useEditorStore.getState().editorTags)) add(t.name, t.value);
  for (const [k, v] of Object.entries(useProjectStore.getState().tags)) add(k, v);
  return out;
}

export function SimCanvas() {
  const doc = useDiagramStore((s) => s.doc);
  const fleet = useMotorControlStore((s) => s.fleet);
  const drives = useMotorControlStore((s) => s.drives);
  const commands = useMotorControlStore((s) => s.commands);
  const ticking = useMotorControlStore((s) => s.ticking);
  const acknowledged = useMotorControlStore((s) => s.acknowledged);
  const lastRejection = useMotorControlStore((s) => s.lastRejection);
  const busVoltage = useMotorControlStore((s) => s.busVoltage_V);
  const emergency = useSafetyStore((s) => s.emergencyLatched);

  const [plotting, setPlotting] = useState(true);
  const [bufferSize, setBufferSize] = useState(60);
  const [samples, setSamples] = useState<Sample[]>([]);
  const [motorId, setMotorId] = useState<string>("");
  const [scopeTags, setScopeTags] = useState<string[]>([]);
  const [tagNames, setTagNames] = useState<string[]>([]);
  const [showWatch, setShowWatch] = useState(false);

  const lineVoltage = useMemo(() => systemLineVoltage(doc), [doc]);

  // A frota vem do unifilar (fonte única); acompanha a edição.
  useEffect(() => {
    useMotorControlStore.getState().syncFromDiagram(doc);
  }, [doc]);

  // Tensão de barramento do projeto (trafo/gerador); sem fonte, fica a premissa do motor.
  useEffect(() => {
    if (lineVoltage) useMotorControlStore.getState().setBusVoltage(lineVoltage);
  }, [lineVoltage]);

  useEffect(() => {
    if (!fleet.some((m) => m.config.id === motorId)) setMotorId(fleet[0]?.config.id ?? "");
  }, [fleet, motorId]);

  // Lista de tags disponíveis (atualizada devagar).
  useEffect(() => {
    const refresh = () => {
      const names = Object.keys(readProjectTagValues()).sort((a, b) => a.localeCompare(b));
      setTagNames((prev) => (prev.join("|") === names.join("|") ? prev : names));
    };
    refresh();
    const id = setInterval(refresh, 2000);
    return () => clearInterval(id);
  }, []);

  // Amostragem: motor selecionado + tags do osciloscópio. Sem fonte = null (sem sinal).
  useEffect(() => {
    if (!plotting) return;
    const id = setInterval(() => {
      if (isDocumentHidden()) return;
      const st = useMotorControlStore.getState();
      const d = motorId ? st.drives[motorId] : undefined;
      const tags = readProjectTagValues();
      setSamples((prev) => {
        const t = prev.length > 0 ? prev[prev.length - 1].t + SAMPLE_MS / 1000 : 0;
        const s: Sample = {
          t: Math.round(t * 100) / 100,
          speed: d ? Math.round(d.speed_rpm) : null,
          current: d ? Math.round(d.current_A * 10) / 10 : null,
          winding: d ? Math.round(d.winding_C * 10) / 10 : null,
        };
        scopeTags.forEach((name, i) => {
          s[`tag${i}`] = tags[name] ?? null;
        });
        const next = [...prev, s];
        const max = Math.round((bufferSize * 1000) / SAMPLE_MS);
        return next.length > max ? next.slice(next.length - max) : next;
      });
    }, SAMPLE_MS);
    return () => clearInterval(id);
  }, [plotting, motorId, scopeTags, bufferSize]);

  const selected = fleet.find((m) => m.config.id === motorId);
  const drive = motorId ? drives[motorId] : undefined;
  const faults = fleet.filter((m) => drives[m.config.id]?.fault);
  const mcc = useMotorControlStore.getState;

  const toggleTag = (name: string) => {
    setScopeTags((prev) =>
      prev.includes(name)
        ? prev.filter((n) => n !== name)
        : prev.length >= MAX_SCOPE_TAGS
          ? prev
          : [...prev, name],
    );
    setSamples([]);
  };

  return (
    <div
      className="relative h-full w-full overflow-auto bg-[--canvas-bg] p-3 md:p-6"
      data-testid="sim-canvas"
    >
      <div
        role="status"
        className="mb-3 flex items-start gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-[11px] font-semibold text-amber-700 dark:text-amber-300"
        data-testid="sim-banner"
      >
        <Warning className="mt-0.5 h-3.5 w-3.5 shrink-0" />
        <span>
          {SIMULATION_BANNER_TEXT} Nenhum comando sai para o campo; não atesta aptidão para operação
          (NR-10/NR-12).
        </span>
      </div>

      {/* Controles da simulação */}
      <div className="mb-4 flex flex-wrap items-center gap-2 rounded border border-border/80 bg-card/40 p-2">
        <button
          type="button"
          onClick={() => mcc().setTicking(!ticking)}
          disabled={fleet.length === 0 || emergency}
          className="inline-flex h-9 items-center gap-1.5 rounded border border-primary/30 bg-primary/10 px-3 text-[11px] font-bold uppercase tracking-wider text-primary hover:bg-primary/20 disabled:cursor-not-allowed disabled:opacity-50"
          data-testid="sim-toggle"
        >
          {ticking ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
          {ticking ? "Pausar simulação" : "Iniciar simulação"}
        </button>
        <button
          type="button"
          onClick={() => mcc().stopAll()}
          disabled={fleet.length === 0}
          className="inline-flex h-9 items-center gap-1.5 rounded border border-border bg-card/60 px-3 text-[11px] font-bold uppercase tracking-wider text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-50"
        >
          <Stop className="h-3.5 w-3.5" /> Parar todos
        </button>
        {emergency ? (
          <button
            type="button"
            onClick={() => useSafetyStore.getState().rearmEmergency("Simulação")}
            className="inline-flex h-9 items-center gap-1.5 rounded border border-destructive bg-destructive/10 px-3 text-[11px] font-bold uppercase tracking-wider text-destructive hover:bg-destructive/20"
            data-testid="sim-rearm"
          >
            <ArrowCounterClockwise className="h-3.5 w-3.5" /> Rearmar emergência
          </button>
        ) : (
          <button
            type="button"
            onClick={() =>
              useSafetyStore.getState().triggerEmergency({
                source: "Simulação",
                reason: "Parada de emergência simulada (SIMULATION_HALT)",
              })
            }
            className="inline-flex h-9 items-center gap-1.5 rounded border border-destructive/50 px-3 text-[11px] font-bold uppercase tracking-wider text-destructive hover:bg-destructive/10"
            data-testid="sim-estop"
          >
            <Power className="h-3.5 w-3.5" /> Emergência (simulada)
          </button>
        )}
        <span className="mx-1 hidden h-5 w-px bg-border sm:block" />
        <button
          type="button"
          onClick={() => setPlotting((p) => !p)}
          className="inline-flex h-9 items-center gap-1.5 rounded border border-border bg-card/60 px-3 text-[11px] font-semibold text-muted-foreground hover:bg-accent hover:text-foreground"
        >
          {plotting ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
          {plotting ? "Congelar gráfico" : "Retomar gráfico"}
        </button>
        <button
          type="button"
          onClick={() => setSamples([])}
          className="inline-flex h-9 items-center gap-1.5 rounded border border-border bg-card/60 px-3 text-[11px] font-semibold text-muted-foreground hover:bg-accent hover:text-foreground"
        >
          <ArrowsClockwise className="h-3.5 w-3.5" /> Limpar
        </button>
        <div className="flex items-center gap-1">
          {[30, 60, 120].map((size) => (
            <button
              key={size}
              type="button"
              onClick={() => setBufferSize(size)}
              aria-pressed={bufferSize === size}
              className={cn(
                "h-9 rounded border px-2.5 font-mono text-[11px]",
                bufferSize === size
                  ? "border-primary bg-primary/20 text-primary"
                  : "border-border bg-card/40 text-muted-foreground hover:bg-accent/40",
              )}
            >
              {size}s
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={() => setShowWatch((v) => !v)}
          aria-pressed={showWatch}
          className={cn(
            "inline-flex h-9 items-center gap-1.5 rounded px-3 text-[11px] font-semibold",
            showWatch
              ? "bg-primary text-primary-foreground"
              : "border border-border bg-card/40 text-muted-foreground hover:bg-accent",
          )}
        >
          <Table className="h-3.5 w-3.5" /> Tabela de tags
        </button>
      </div>

      {lastRejection && (
        <div className="mb-3 flex items-start justify-between gap-2 rounded border border-destructive/40 bg-destructive/5 px-3 py-2 text-[11px] text-destructive">
          <span>
            Comando recusado{lastRejection.motorId !== "*" ? ` (${lastRejection.motorId})` : ""}:{" "}
            {lastRejection.reason}
          </span>
          <button
            type="button"
            onClick={() => mcc().clearRejection()}
            className="h-7 shrink-0 rounded px-2 font-semibold hover:bg-destructive/10"
          >
            Fechar
          </button>
        </div>
      )}

      {showWatch && (
        <div className="mb-4 rounded-md border border-border bg-card shadow-lg">
          <div className="h-72 overflow-auto">
            <WatchTable />
          </div>
        </div>
      )}

      {/* Motores do unifilar */}
      <section
        className="mb-4 rounded-md border border-border/80 bg-card/60 p-3"
        data-testid="sim-motors"
      >
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
            Motores do unifilar ({fleet.length})
          </h3>
          <span className="text-[10px] text-muted-foreground">
            Barramento: {busVoltage} V
            {lineVoltage ? " (do projeto)" : " (premissa — sem trafo/gerador no unifilar)"}
          </span>
        </div>
        {fleet.length === 0 ? (
          <p className="rounded border border-dashed border-border/60 p-3 text-xs text-muted-foreground">
            Nenhum motor no unifilar. Desenhe um ramal (biblioteca → Kits de partida) para simular a
            partida, a corrente e as proteções.
          </p>
        ) : (
          <ul className="grid grid-cols-1 gap-2 md:grid-cols-2 xl:grid-cols-3">
            {fleet.map((m) => {
              const d = drives[m.config.id];
              const run = commands[m.config.id] ?? false;
              const flashing = isFaultUnacknowledged(d, acknowledged, m.config.id);
              return (
                <li
                  key={m.config.id}
                  className={cn(
                    "rounded border p-2 text-xs",
                    m.config.id === motorId ? "border-primary/60" : "border-border/60",
                    d?.fault && "border-destructive/60 bg-destructive/5",
                  )}
                >
                  <button
                    type="button"
                    onClick={() => setMotorId(m.config.id)}
                    className="flex w-full items-center justify-between gap-2 text-left"
                  >
                    <span className="truncate font-semibold">
                      {m.config.tag}
                      <span className="ml-1 font-normal text-muted-foreground">
                        {m.config.power_kW} kW · {m.config.startMethod}
                      </span>
                    </span>
                    <span
                      className={cn(
                        "shrink-0 rounded px-1.5 py-0.5 text-[10px] font-bold uppercase",
                        d?.fault
                          ? "bg-destructive text-destructive-foreground"
                          : d?.runState === "RUNNING" || d?.runState === "STARTING"
                            ? "bg-success/20 text-success"
                            : "bg-muted text-muted-foreground",
                        flashing && "animate-pulse motion-reduce:animate-none",
                      )}
                    >
                      {RUN_STATE_LABEL[d?.runState ?? "STOPPED"]}
                    </span>
                  </button>
                  <div className="mt-1 grid grid-cols-3 gap-1 font-mono text-[11px]">
                    <span>{d ? Math.round(d.speed_rpm) : "—"} rpm</span>
                    <span>{d ? d.current_A.toFixed(1) : "—"} A</span>
                    <span>{d ? d.winding_C.toFixed(0) : "—"} °C</span>
                  </div>
                  {d?.fault && (
                    <p className="mt-1 text-[11px] text-destructive">{d.fault.message}</p>
                  )}
                  <div className="mt-2 flex flex-wrap gap-1">
                    <button
                      type="button"
                      onClick={() => mcc().commandMotor(m.config.id, !run)}
                      disabled={!ticking || !!d?.fault}
                      className="h-8 rounded border border-border px-2.5 text-[11px] font-semibold hover:bg-accent disabled:opacity-40"
                      title={ticking ? undefined : "Inicie a simulação primeiro"}
                    >
                      {run ? "Desligar" : "Ligar"}
                    </button>
                    {d?.fault && flashing && (
                      <button
                        type="button"
                        onClick={() => mcc().acknowledgeFault(m.config.id)}
                        className="inline-flex h-8 items-center gap-1 rounded border border-border px-2.5 text-[11px] font-semibold hover:bg-accent"
                      >
                        <Check className="h-3 w-3" /> Reconhecer
                      </button>
                    )}
                    {d?.fault && (
                      <button
                        type="button"
                        onClick={() => mcc().resetMotor(m.config.id)}
                        className="h-8 rounded border border-border px-2.5 text-[11px] font-semibold hover:bg-accent"
                      >
                        Rearmar
                      </button>
                    )}
                  </div>
                  {m.issues.length > 0 && (
                    <p className="mt-1 text-[10px] text-amber-600 dark:text-amber-400">
                      {m.issues[0]}
                    </p>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* Gráficos */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <ChartCard
          label={`Rotação ${selected ? selected.config.tag : ""} (rpm)`}
          seriesKey="speed"
          color={SERIES_COLORS[0]}
          data={samples}
          unit=" rpm"
          empty={selected ? "Inicie a simulação e ligue o motor." : "Sem motor no unifilar."}
        />
        <ChartCard
          label={`Corrente ${selected ? selected.config.tag : ""} (A)`}
          seriesKey="current"
          color={SERIES_COLORS[1]}
          data={samples}
          unit=" A"
          empty={selected ? "Inicie a simulação e ligue o motor." : "Sem motor no unifilar."}
        />
        <ChartCard
          label={`Enrolamento ${selected ? selected.config.tag : ""} (°C)`}
          seriesKey="winding"
          color={SERIES_COLORS[2]}
          data={samples}
          unit=" °C"
          empty={selected ? "Inicie a simulação e ligue o motor." : "Sem motor no unifilar."}
        />
        <div className="rounded-md border border-border/80 bg-card/60 p-3" data-testid="sim-scope">
          <p className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
            Osciloscópio de tags (até {MAX_SCOPE_TAGS})
          </p>
          {tagNames.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              O projeto ainda não tem tags com valor (Ladder, CLP ou SCADA).
            </p>
          ) : (
            <div className="flex max-h-28 flex-wrap gap-1 overflow-auto">
              {tagNames.map((name) => {
                const idx = scopeTags.indexOf(name);
                return (
                  <button
                    key={name}
                    type="button"
                    onClick={() => toggleTag(name)}
                    aria-pressed={idx >= 0}
                    className={cn(
                      "h-8 rounded border px-2 font-mono text-[11px]",
                      idx >= 0
                        ? "border-transparent text-background"
                        : "border-border text-muted-foreground hover:bg-accent",
                    )}
                    style={idx >= 0 ? { background: SERIES_COLORS[idx] } : undefined}
                  >
                    {name}
                  </button>
                );
              })}
            </div>
          )}
          {scopeTags.length > 0 && (
            <div className="mt-2 h-36">
              <ResponsiveContainer>
                <AreaChart data={samples}>
                  <XAxis dataKey="t" hide />
                  <YAxis hide domain={["auto", "auto"]} />
                  <Tooltip
                    contentStyle={{
                      background: "var(--color-card)",
                      border: "1px solid var(--color-border)",
                      fontSize: 10,
                    }}
                  />
                  {scopeTags.map((name, i) => (
                    <Area
                      key={name}
                      type="stepAfter"
                      dataKey={`tag${i}`}
                      name={name}
                      stroke={SERIES_COLORS[i]}
                      fill="transparent"
                      connectNulls={false}
                      isAnimationActive={false}
                    />
                  ))}
                </AreaChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      </div>

      {faults.length > 0 && (
        <p className="mt-3 text-[11px] text-destructive" data-testid="sim-fault-count">
          {faults.length} motor(es) desarmado(s): {faults.map((m) => m.config.tag).join(", ")}.
        </p>
      )}

      <p className="mt-3 text-[10px] text-muted-foreground" data-testid="sim-status-line">
        Simulação: {emergency ? "emergência travada" : ticking ? "rodando" : "parada"} · amostragem{" "}
        {SAMPLE_MS} ms · Amostras <span data-testid="sim-sample-count">{samples.length}</span>
        {selected
          ? ` · ${selected.config.tag}: ${RUN_STATE_LABEL[drive?.runState ?? "STOPPED"]}`
          : ""}
      </p>

      <div className="mt-4" data-tour="sim-scenarios">
        <TestScenariosPanel />
      </div>
      <div className="mt-4" data-tour="sim-bridge">
        <UnifilarLadderBridgePanel />
      </div>
      <div className="mt-4" data-tour="sim-studies">
        <ElectricalStudyPanel />
      </div>
    </div>
  );
}

function ChartCard({
  label,
  seriesKey,
  color,
  data,
  unit,
  empty,
}: {
  label: string;
  seriesKey: string;
  color: string;
  data: Sample[];
  unit: string;
  empty: string;
}) {
  const last = data.length > 0 ? data[data.length - 1][seriesKey] : null;
  const hasSignal = data.some((d) => typeof d[seriesKey] === "number");
  const gid = chartGradientId(seriesKey);
  return (
    <div className="rounded-md border border-border/80 bg-card/60 p-3">
      <div className="mb-2 flex items-center justify-between gap-2 font-mono text-[11px]">
        <span className="flex min-w-0 items-center gap-1.5 truncate font-semibold uppercase tracking-wider text-muted-foreground">
          <Pulse className="h-3.5 w-3.5 shrink-0" style={{ color }} />
          {label}
        </span>
        <span className="shrink-0 text-sm font-bold" style={{ color }}>
          {typeof last === "number" ? `${last}${unit}` : "sem sinal"}
        </span>
      </div>
      <div className="h-40">
        {!hasSignal ? (
          <div className="flex h-full w-full items-center justify-center rounded border border-dashed border-border/50 bg-background/20 px-3 text-center text-[11px] text-muted-foreground">
            {empty}
          </div>
        ) : (
          <ResponsiveContainer>
            <AreaChart data={data}>
              <defs>
                <linearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={color} stopOpacity={0.4} />
                  <stop offset="100%" stopColor={color} stopOpacity={0} />
                </linearGradient>
              </defs>
              <XAxis dataKey="t" hide />
              <YAxis hide domain={["auto", "auto"]} />
              <Tooltip
                contentStyle={{
                  background: "var(--color-card)",
                  border: "1px solid var(--color-border)",
                  fontSize: 10,
                }}
              />
              <Area
                type="monotone"
                dataKey={seriesKey}
                stroke={color}
                fill={`url(#${gid})`}
                connectNulls={false}
                isAnimationActive={false}
              />
            </AreaChart>
          </ResponsiveContainer>
        )}
      </div>
    </div>
  );
}
