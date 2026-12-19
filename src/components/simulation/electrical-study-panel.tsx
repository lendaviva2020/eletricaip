// Painel de estudos elétricos de potência — curto-circuito (IEC 60909),
// seletividade (IEC 60947-2), arco elétrico (IEEE 1584-2002), partida de motor
// × relé térmico (IEC 60947-4-1) e queda de tensão (NBR 5410).
//
// Os dados vêm do UNIFILAR do projeto (nada pré-preenchido com valor típico);
// o cálculo roda no navegador (motor puro) e o histórico é gravado no servidor
// quando possível. Resultados são apoio de engenharia (Termos §10).
import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import {
  deleteElectricalStudy,
  listElectricalStudies,
  runElectricalStudy,
} from "@/lib/electrical-sim.functions";
import {
  computeElectricalStudy,
  StudyInput,
  studyResultCsv,
  studyResultRows,
  type ComputedStudy,
  type StudyKind,
} from "@/lib/simulation/electrical-study-compute";
import {
  studySourcesFromDiagram,
  type StudySource,
} from "@/lib/simulation/study-inputs-from-diagram";
import { downloadStudyPdf } from "@/lib/simulation/electrical-study-pdf";
import { useProjectStore } from "@/lib/project-store";
import { useDiagramStore } from "@/lib/diagram/store";
import { useUnifiedProjectStore, type UnifiedProjectDoc } from "@/lib/model";
import { isDemoProject } from "@/lib/use-project-persistence";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Calculator,
  Play,
  Trash,
  Lightning,
  DownloadSimple,
  Warning,
  Info,
} from "@phosphor-icons/react";
import { useI18n } from "@/lib/i18n";

export type { StudyKind };

const KIND_LABEL: Record<StudyKind, string> = {
  short_circuit: "Curto-circuito (IEC 60909)",
  selectivity: "Seletividade (IEC 60947-2)",
  arc_flash: "Arco elétrico (IEEE 1584)",
  thermal: "Partida de motor × relé térmico (IEC 60947-4-1)",
  voltage_drop: "Queda de tensão (NBR 5410)",
};

type FieldDef =
  | { key: string; label: string; unit?: string; type: "number"; required: boolean }
  | {
      key: string;
      label: string;
      type: "select";
      options: Array<[string, string]>;
      required: boolean;
    };

const FIELDS: Record<StudyKind, FieldDef[]> = {
  short_circuit: [
    { key: "power_kVA", label: "Potência do trafo", unit: "kVA", type: "number", required: true },
    { key: "secondary_V", label: "Tensão nominal sec.", unit: "V", type: "number", required: true },
    { key: "impedance_pct", label: "uk de placa", unit: "%", type: "number", required: true },
    { key: "voltage_V", label: "Tensão de serviço", unit: "V", type: "number", required: true },
    { key: "xr", label: "X/R de placa", type: "number", required: false },
    {
      key: "vector",
      label: "Grupo vetorial",
      type: "select",
      options: [
        ["Dyn11", "Dyn11"],
        ["Dyn1", "Dyn1"],
        ["Yyn0", "Yyn0"],
        ["YNd11", "YNd11"],
      ],
      required: true,
    },
    {
      key: "earthing",
      label: "Aterramento",
      type: "select",
      options: [
        ["TN-S", "TN-S"],
        ["TN-C", "TN-C"],
        ["TN-C-S", "TN-C-S"],
        ["TT", "TT"],
        ["IT", "IT"],
      ],
      required: true,
    },
  ],
  selectivity: [
    { key: "upRating", label: "Montante In", unit: "A", type: "number", required: true },
    {
      key: "upCurve",
      label: "Montante curva",
      type: "select",
      options: [
        ["B", "B"],
        ["C", "C"],
        ["D", "D"],
        ["K", "K"],
        ["Z", "Z"],
        ["setting", "Ajuste em A"],
      ],
      required: true,
    },
    { key: "upInst", label: "Montante instantâneo", unit: "A", type: "number", required: false },
    { key: "downRating", label: "Jusante In", unit: "A", type: "number", required: true },
    {
      key: "downCurve",
      label: "Jusante curva",
      type: "select",
      options: [
        ["B", "B"],
        ["C", "C"],
        ["D", "D"],
        ["K", "K"],
        ["Z", "Z"],
        ["setting", "Ajuste em A"],
      ],
      required: true,
    },
    { key: "downInst", label: "Jusante instantâneo", unit: "A", type: "number", required: false },
    { key: "fault", label: "Curto no ponto do jusante", unit: "A", type: "number", required: true },
  ],
  arc_flash: [
    { key: "ik_kA", label: "Curto franco Ibf", unit: "kA", type: "number", required: true },
    { key: "voltage_kV", label: "Tensão", unit: "kV", type: "number", required: true },
    { key: "clearing", label: "Tempo de eliminação", unit: "s", type: "number", required: true },
    {
      key: "equipment",
      label: "Equipamento",
      type: "select",
      options: [
        ["panel", "Painel / CCM"],
        ["switchgear", "Quadro de distribuição"],
        ["cable", "Cabo"],
        ["open_air", "Ao ar livre"],
      ],
      required: true,
    },
    { key: "working", label: "Dist. de trabalho", unit: "mm", type: "number", required: true },
    { key: "gap", label: "Gap entre condutores", unit: "mm", type: "number", required: true },
    {
      key: "grounded",
      label: "Sistema",
      type: "select",
      options: [
        ["yes", "Aterrado"],
        ["no", "Isolado (IT)"],
      ],
      required: true,
    },
  ],
  thermal: [
    { key: "In", label: "In do motor", unit: "A", type: "number", required: true },
    { key: "Istart", label: "Corrente de partida", unit: "A", type: "number", required: true },
    { key: "duration", label: "Tempo de partida", unit: "s", type: "number", required: true },
    {
      key: "tripClass",
      label: "Classe do relé",
      type: "select",
      options: [
        ["10A", "10A"],
        ["10", "10"],
        ["20", "20"],
        ["30", "30"],
      ],
      required: true,
    },
    { key: "relaySetting", label: "Ajuste do relé Ir", unit: "A", type: "number", required: false },
  ],
  voltage_drop: [
    { key: "current", label: "Corrente Ib", unit: "A", type: "number", required: true },
    { key: "length", label: "Comprimento", unit: "m", type: "number", required: true },
    { key: "cable", label: "Seção", unit: "mm²", type: "number", required: true },
    { key: "voltage", label: "Tensão do circuito", unit: "V", type: "number", required: true },
    {
      key: "phases",
      label: "Circuito",
      type: "select",
      options: [
        ["3", "Trifásico"],
        ["1", "Monofásico"],
      ],
      required: true,
    },
    { key: "cosphi", label: "cos φ da carga", type: "number", required: true },
    {
      key: "method",
      label: "Método (NBR 5410)",
      type: "select",
      options: (["A1", "A2", "B1", "B2", "C", "D", "E", "F"] as const).map((m) => [m, m]),
      required: true,
    },
    { key: "temp", label: "Temp. ambiente", unit: "°C", type: "number", required: false },
    { key: "grouped", label: "Circuitos agrupados", type: "number", required: false },
    { key: "breaker", label: "In da proteção", unit: "A", type: "number", required: false },
  ],
};

const MANUAL = "__manual__";

/** Campos obrigatórios em branco/inválidos. */
export function missingStudyFields(kind: StudyKind, v: Record<string, string>): string[] {
  const out: string[] = [];
  for (const f of FIELDS[kind]) {
    const raw = (v[f.key] ?? "").trim();
    if (f.type === "number") {
      if (raw === "" && !f.required) continue;
      const n = Number(raw.replace(",", "."));
      if (raw === "" || !Number.isFinite(n) || n <= 0) out.push(f.label);
    } else if (f.required && raw === "") out.push(f.label);
  }
  if (kind === "selectivity") {
    if (v.upCurve === "setting" && !(Number(v.upInst) > 0)) out.push("Montante instantâneo");
    if (v.downCurve === "setting" && !(Number(v.downInst) > 0)) out.push("Jusante instantâneo");
  }
  return out;
}

/** Monta a entrada validada do estudo a partir do formulário (só campos preenchidos). */
export function buildStudyPayload(kind: StudyKind, v: Record<string, string>): unknown {
  const n = (k: string): number | undefined => {
    const raw = (v[k] ?? "").trim().replace(",", ".");
    if (raw === "") return undefined;
    const x = Number(raw);
    return Number.isFinite(x) ? x : undefined;
  };
  const curveOf = (k: string) => {
    const c = v[k];
    return c === "B" || c === "C" || c === "D" || c === "K" || c === "Z" ? c : undefined;
  };
  switch (kind) {
    case "short_circuit":
      return {
        kind,
        transformer: {
          power_kVA: n("power_kVA"),
          secondary_V: n("secondary_V"),
          impedance_pct: n("impedance_pct"),
          vector_group: v.vector || undefined,
          x_r_ratio: n("xr"),
        },
        voltage_V: n("voltage_V"),
        earthing: v.earthing || undefined,
        devices: [],
      };
    case "selectivity":
      return {
        kind,
        upstream: {
          id: "Montante",
          type: v.upCurve === "setting" ? "MCCB" : "MCB",
          rating_A: n("upRating"),
          curve: curveOf("upCurve"),
          instantaneous_A: v.upCurve === "setting" ? n("upInst") : undefined,
        },
        downstream: {
          id: "Jusante",
          type: v.downCurve === "setting" ? "MCCB" : "MCB",
          rating_A: n("downRating"),
          curve: curveOf("downCurve"),
          instantaneous_A: v.downCurve === "setting" ? n("downInst") : undefined,
        },
        faultCurrent_A: n("fault"),
      };
    case "arc_flash":
      return {
        kind,
        ik_kA: n("ik_kA"),
        voltage_kV: n("voltage_kV"),
        clearingTime_s: n("clearing"),
        workingDistance_mm: n("working"),
        electrodeGap_mm: n("gap"),
        equipment: v.equipment || undefined,
        grounded: v.grounded === "no" ? false : true,
      };
    case "thermal":
      return {
        kind,
        motors: [
          {
            motorId: v.__label || "Motor",
            In_A: n("In"),
            Istart_A: n("Istart"),
            duration_s: n("duration"),
            tripClass: v.tripClass || undefined,
            relaySetting_A: n("relaySetting"),
          },
        ],
      };
    case "voltage_drop":
      return {
        kind,
        circuits: [
          {
            circuitId: (v.__label || "Circuito").slice(0, 40),
            current_A: n("current"),
            length_m: n("length"),
            cable_mm2: n("cable"),
            voltage_V: n("voltage"),
            cosphi: n("cosphi"),
            phases: v.phases === "1" ? 1 : 3,
            installationMethod: v.method || undefined,
            ambientTemp_C: n("temp"),
            groupedCircuits: n("grouped") !== undefined ? Math.round(n("grouped")!) : undefined,
            breaker_A: n("breaker"),
          },
        ],
      };
  }
}

function emptyValues(kind: StudyKind): Record<string, string> {
  return Object.fromEntries(FIELDS[kind].map((f) => [f.key, ""]));
}

const fmtNum = (v: number | undefined): string =>
  typeof v === "number" && Number.isFinite(v) && v > 0 ? String(v) : "";

/**
 * Valores do estudo a partir do modelo canônico (unificado). Só o que o
 * projeto informa — campo sem dado volta vazio (pendente), nunca um valor típico.
 */
export function deriveStudyDefaultsFromModel(
  doc: UnifiedProjectDoc,
  kind: StudyKind,
): { values: Record<string, string>; inputEquipmentIds: string[] } {
  const values = emptyValues(kind);
  const equipments = Object.values(doc.engineering.equipments);
  if (kind === "short_circuit") {
    const trafo = equipments.find((e) => e.catalogType === "transformer");
    if (!trafo) return { values, inputEquipmentIds: [] };
    const secV = trafo.specs.secondaryV ?? trafo.specs.voltageV;
    values.power_kVA = fmtNum(trafo.specs.apparentPowerKva);
    values.secondary_V = fmtNum(secV);
    values.voltage_V = fmtNum(secV);
    values.impedance_pct = fmtNum(trafo.specs.impedancePct);
    return { values, inputEquipmentIds: [trafo.id] };
  }
  if (kind === "arc_flash") {
    const sc = doc.studies["study_short_circuit"];
    const ik = (sc?.results as { shortCircuit?: { Ik3ph_kA?: number } } | undefined)?.shortCircuit
      ?.Ik3ph_kA;
    values.ik_kA = fmtNum(ik);
    return {
      values,
      inputEquipmentIds: equipments
        .filter((e) => e.catalogType === "transformer" || e.catalogType === "breaker")
        .map((e) => e.id),
    };
  }
  if (kind === "thermal") {
    const motor = equipments.find((e) => e.catalogType === "motor");
    if (!motor) return { values, inputEquipmentIds: [] };
    values.In = fmtNum(motor.specs.nominalCurrentA);
    return { values, inputEquipmentIds: [motor.id] };
  }
  return { values, inputEquipmentIds: [] };
}

function downloadText(name: string, text: string, mime: string) {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

interface Shown {
  kind: StudyKind;
  label: string;
  computed: ComputedStudy;
  inputs: Array<[string, string]>;
  /** Campos opcionais não informados no momento do cálculo. */
  pending: string[];
  /** Premissas da origem dos dados (unifilar). */
  notes: string[];
}

/** Campos opcionais deixados em branco (o cálculo seguiu sem eles). */
export function optionalFieldsMissing(kind: StudyKind, v: Record<string, string>): string[] {
  return FIELDS[kind]
    .filter((f) => !f.required && (v[f.key] ?? "").trim() === "")
    .map((f) => `${f.label} (opcional, não informado)`);
}

export function ElectricalStudyPanel() {
  const { t } = useI18n();
  const projectId = useProjectStore((s) => s.projectId);
  const doc = useDiagramStore((s) => s.doc);
  const [kind, setKind] = useState<StudyKind>("short_circuit");
  const sources = useMemo<StudySource[]>(() => studySourcesFromDiagram(doc, kind), [doc, kind]);
  const [sourceId, setSourceId] = useState<string>(MANUAL);
  const [values, setValues] = useState<Record<string, string>>(() => emptyValues("short_circuit"));
  const [result, setResult] = useState<Shown | null>(null);
  const [previous, setPrevious] = useState<Shown | null>(null);
  const [saveNote, setSaveNote] = useState<string | null>(null);
  const local = isDemoProject(projectId);

  const source = sources.find((s) => s.id === sourceId);

  // Ao trocar de estudo: escolhe a 1ª fonte do unifilar (ou manual vazio).
  useEffect(() => {
    const first = studySourcesFromDiagram(useDiagramStore.getState().doc, kind)[0];
    setSourceId(first ? first.id : MANUAL);
    setValues({ ...emptyValues(kind), ...(first?.values ?? {}) });
    setResult(null);
    setPrevious(null);
    setSaveNote(null);
  }, [kind]);

  const pickSource = (id: string) => {
    setSourceId(id);
    const src = sources.find((s) => s.id === id);
    setValues({ ...emptyValues(kind), ...(src?.values ?? {}) });
  };

  const runStudy = useServerFn(runElectricalStudy);
  const listStudies = useServerFn(listElectricalStudies);
  const removeStudy = useServerFn(deleteElectricalStudy);

  const history = useQuery({
    queryKey: ["electrical-studies", projectId],
    queryFn: () => listStudies({ data: { projectId } }) as Promise<Array<Record<string, unknown>>>,
    enabled: Boolean(projectId) && !local,
    retry: 1,
  });

  const missing = missingStudyFields(kind, values);
  const setField = (key: string, value: string) => setValues((prev) => ({ ...prev, [key]: value }));

  const handleRun = async () => {
    if (missing.length > 0) {
      toast.error(`Preencha: ${missing.join(", ")}.`);
      return;
    }
    const label = source?.label ?? "Entrada manual";
    const parsed = StudyInput.safeParse(buildStudyPayload(kind, { ...values, __label: label }));
    if (!parsed.success) {
      toast.error(
        `Dado fora da faixa aceita: ${parsed.error.issues.map((i) => i.path.join(".")).join(", ")}`,
      );
      return;
    }
    let computed: ComputedStudy;
    try {
      computed = computeElectricalStudy(parsed.data);
    } catch (err) {
      toast.error(`Falha no cálculo: ${(err as Error).message}`);
      return;
    }
    const inputs = FIELDS[kind]
      .filter((f) => (values[f.key] ?? "") !== "")
      .map((f): [string, string] => {
        const raw = values[f.key];
        const shownValue =
          f.type === "select" ? (f.options.find(([k]) => k === raw)?.[1] ?? raw) : raw;
        return [f.label + (f.type === "number" && f.unit ? ` (${f.unit})` : ""), shownValue];
      });
    const shown: Shown = {
      kind,
      label,
      computed,
      inputs,
      pending: optionalFieldsMissing(kind, values),
      notes: source?.notes ?? [],
    };
    setPrevious(result && result.kind === kind ? result : null);
    setResult(shown);
    useUnifiedProjectStore.getState().upsertStudy({
      id: `study_${kind}`,
      studyType: kind,
      title: KIND_LABEL[kind],
      inputEquipmentIds: source?.equipmentIds ?? [],
      status: "valid",
      parameters: parsed.data as unknown as Record<string, unknown>,
      results: computed.results as unknown as Record<string, unknown>,
    });
    if (!projectId || local) {
      setSaveNote("Projeto local de demonstração: o resultado não é salvo no histórico.");
      return;
    }
    setSaveNote("Salvando no histórico…");
    try {
      await runStudy({ data: { projectId, study: parsed.data, persist: true } });
      setSaveNote("Salvo no histórico do projeto.");
      void history.refetch();
    } catch (err) {
      setSaveNote(`Calculado, mas não salvo no histórico: ${(err as Error).message}`);
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await removeStudy({ data: { id } });
      toast.success("Registro removido.");
      void history.refetch();
    } catch (err) {
      toast.error(`Falha ao remover: ${(err as Error).message}`);
    }
  };

  const exportCsv = () => {
    if (!result) return;
    const csv = studyResultCsv(
      `${KIND_LABEL[result.kind]} — ${result.label}`,
      result.computed,
      result.inputs,
    );
    downloadText(`estudo-${result.kind}.csv`, csv, "text/csv;charset=utf-8");
  };

  const exportPdf = () => {
    if (!result) return;
    downloadStudyPdf(result.kind, {
      title: `${KIND_LABEL[result.kind]} — ${result.label}`,
      computed: result.computed,
      inputs: result.inputs,
      pending: result.pending,
      notes: result.notes,
    });
  };

  const rows = result ? studyResultRows(result.computed.results) : [];
  const prevMap = new Map(previous ? studyResultRows(previous.computed.results) : []);

  return (
    <Card className="border-border/50" data-testid="electrical-study-panel">
      <CardHeader>
        <div className="flex items-center gap-2">
          <Calculator className="h-4 w-4" />
          <CardTitle>{t("editors.powerStudies")}</CardTitle>
        </div>
        <CardDescription>
          Dados lidos do unifilar do projeto; o que faltar fica pendente. Apoio de engenharia — não
          substitui projeto executivo nem laudo de profissional habilitado (NR-10).
        </CardDescription>
      </CardHeader>

      <CardContent className="space-y-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label>Estudo</Label>
            <Select value={kind} onValueChange={(v) => setKind(v as StudyKind)}>
              <SelectTrigger className="h-10" data-testid="study-kind">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {Object.entries(KIND_LABEL).map(([value, label]) => (
                  <SelectItem key={value} value={value}>
                    {label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label>Origem dos dados</Label>
            <Select value={sourceId} onValueChange={pickSource}>
              <SelectTrigger className="h-10" data-testid="study-source">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {sources.map((s) => (
                  <SelectItem key={s.id} value={s.id}>
                    Unifilar: {s.label}
                  </SelectItem>
                ))}
                <SelectItem value={MANUAL}>Entrada manual</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>

        {sources.length === 0 && (
          <p className="flex items-start gap-2 rounded border border-border/60 bg-muted/20 p-2 text-xs text-muted-foreground">
            <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />O unifilar ainda não tem os equipamentos
            deste estudo (
            {kind === "short_circuit"
              ? "transformador"
              : kind === "selectivity"
                ? "dois disjuntores em série"
                : kind === "arc_flash"
                  ? "barramento/CCM alimentado"
                  : kind === "thermal"
                    ? "motor"
                    : "cabo com carga"}
            ). Desenhe no unifilar ou preencha manualmente.
          </p>
        )}
        {source && source.notes.length > 0 && (
          <ul className="space-y-1 rounded border border-amber-500/30 bg-amber-500/5 p-2 text-xs text-amber-600 dark:text-amber-400">
            {source.notes.map((n) => (
              <li key={n} className="flex items-start gap-1.5">
                <Warning className="mt-0.5 h-3 w-3 shrink-0" />
                {n}
              </li>
            ))}
          </ul>
        )}

        <div className="grid grid-cols-1 gap-3 min-[420px]:grid-cols-2 lg:grid-cols-4">
          {FIELDS[kind].map((f) => (
            <div key={f.key} className="space-y-1">
              <Label className="text-[11px] text-muted-foreground">
                {f.label}
                {f.type === "number" && f.unit ? ` (${f.unit})` : ""}
                {!f.required ? " · opcional" : ""}
              </Label>
              {f.type === "number" ? (
                <Input
                  type="number"
                  inputMode="decimal"
                  value={values[f.key] ?? ""}
                  placeholder="pendente"
                  onChange={(e) => setField(f.key, e.target.value)}
                  aria-label={f.label}
                  className={`h-10 font-mono text-sm ${
                    f.required && (values[f.key] ?? "") === "" ? "border-amber-500/60" : ""
                  }`}
                />
              ) : (
                <Select value={values[f.key] ?? ""} onValueChange={(v) => setField(f.key, v)}>
                  <SelectTrigger
                    className={`h-10 ${
                      f.required && (values[f.key] ?? "") === "" ? "border-amber-500/60" : ""
                    }`}
                    aria-label={f.label}
                  >
                    <SelectValue placeholder="pendente" />
                  </SelectTrigger>
                  <SelectContent>
                    {f.options.map(([k, label]) => (
                      <SelectItem key={k} value={k}>
                        {label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            </div>
          ))}
        </div>

        {missing.length > 0 && (
          <p className="text-xs text-amber-600 dark:text-amber-400" data-testid="study-missing">
            Pendente: {missing.join(", ")}.
          </p>
        )}

        <Button
          onClick={handleRun}
          disabled={missing.length > 0}
          className="h-10 w-full"
          data-testid="study-run"
        >
          <Play className="mr-2 h-4 w-4" /> Calcular estudo
        </Button>

        {result && (
          <div
            className="space-y-3 rounded-lg border border-border/50 p-3 sm:p-4"
            data-testid="study-result"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="flex items-center gap-2 font-medium">
                <Lightning className="h-4 w-4 text-primary" />
                Resultado — {result.label}
              </p>
              <div className="flex items-center gap-2">
                <Badge variant="outline" className="text-[10px]">
                  {result.computed.standard}
                </Badge>
                <Button size="sm" variant="outline" className="h-9" onClick={exportCsv}>
                  <DownloadSimple className="mr-1 h-3.5 w-3.5" /> CSV
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-9"
                  onClick={exportPdf}
                  data-testid="study-export-pdf"
                >
                  <DownloadSimple className="mr-1 h-3.5 w-3.5" /> PDF
                </Button>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-[10px] uppercase tracking-wider text-muted-foreground">
                    <th className="py-1 pr-3 font-medium">Grandeza</th>
                    <th className="py-1 pr-3 font-medium">Valor</th>
                    {previous && <th className="py-1 font-medium">Cálculo anterior</th>}
                  </tr>
                </thead>
                <tbody>
                  {rows.map(([k, v]) => {
                    const before = prevMap.get(k);
                    return (
                      <tr key={k} className="border-t border-border/30 align-top">
                        <td className="py-1 pr-3 text-muted-foreground">{k}</td>
                        <td className="py-1 pr-3 font-mono font-medium break-words">{v}</td>
                        {previous && (
                          <td
                            className={`py-1 font-mono text-xs ${
                              before !== undefined && before !== v
                                ? "text-primary"
                                : "text-muted-foreground"
                            }`}
                          >
                            {before ?? "—"}
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {result.computed.warnings.length > 0 && (
              <ul className="space-y-1 text-xs text-amber-600 dark:text-amber-400">
                {result.computed.warnings.map((w) => (
                  <li key={w} className="flex items-start gap-2">
                    <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500" />
                    {w}
                  </li>
                ))}
              </ul>
            )}
            {saveNote && (
              <p className="text-[11px] text-muted-foreground" data-testid="study-save-note">
                {saveNote}
              </p>
            )}
          </div>
        )}

        {!local && projectId && (
          <div className="space-y-2">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              Histórico do projeto
            </p>
            {history.isLoading ? (
              <p className="text-xs text-muted-foreground">Carregando histórico…</p>
            ) : history.isError ? (
              <p className="text-xs text-destructive">
                Não foi possível carregar o histórico: {(history.error as Error).message}
              </p>
            ) : (history.data ?? []).length === 0 ? (
              <p className="text-xs text-muted-foreground">Nenhum estudo salvo ainda.</p>
            ) : (
              <ul className="divide-y divide-border/40 rounded border border-border/50">
                {(history.data ?? []).slice(0, 10).map((row) => (
                  <li key={String(row.id)} className="flex items-center gap-2 px-2 py-1.5 text-xs">
                    <span className="font-mono text-muted-foreground">
                      {new Date(String(row.created_at)).toLocaleString("pt-BR")}
                    </span>
                    <span className="flex-1 truncate">
                      {KIND_LABEL[String(row.simulation_type) as StudyKind] ??
                        String(row.simulation_type)}
                    </span>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-9 w-9 text-muted-foreground hover:text-destructive"
                      onClick={() => handleDelete(String(row.id))}
                      aria-label="Remover registro"
                    >
                      <Trash className="h-3.5 w-3.5" />
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

export default ElectricalStudyPanel;
