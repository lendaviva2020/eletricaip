// Estudos elétricos de potência — validação (Zod) e cálculo PUROS.
//
// Usado pela server function (que só acrescenta autorização e persistência) e
// pelo painel da Simulação, que calcula na hora no navegador — o resultado não
// depende do servidor. Nada aqui atesta aptidão para operação (Termos §10).
import { z } from "zod";
import {
  arcEnergyExceedsPpe,
  arcFlashIEEE1584,
  checkBreakingCapacity,
  motorStartThermal,
  selectivityIEC60947,
  shortCircuitIEC60909,
  voltageDropCircuit,
  type ArcFlashResult,
  type CapacityCheck,
  type MotorStartThermalResult,
  type ProtectionDevice,
  type SelectivityResult,
  type ShortCircuitResult,
  type VoltageDropResult,
} from "@/lib/electrical-sim";

/** Forma serializável do resultado (concreta: a server function valida serializabilidade). */
export interface ElectricalStudyResults {
  shortCircuit?: ShortCircuitResult;
  breakingCapacity?: CapacityCheck[];
  selectivity?: SelectivityResult;
  arcFlash?: ArcFlashResult;
  motorStarts?: MotorStartThermalResult[];
  circuits?: VoltageDropResult[];
}

export const EarthingInput = z.enum(["TN-S", "TN-C", "TN-C-S", "TT", "IT"]);

const TransformerInput = z.object({
  power_kVA: z.number().positive().max(10000),
  secondary_V: z.number().positive().max(30000),
  impedance_pct: z.number().gt(0).max(30),
  vector_group: z.string().max(12).optional(),
  x_r_ratio: z.number().positive().max(100).optional(),
});

const ProtectionInput = z.object({
  id: z.string().min(1).max(40),
  type: z.enum(["MCB", "MCCB", "ACB", "fuse", "thermal_overload", "motor_protection"]),
  rating_A: z.number().positive().max(6300),
  curve: z.enum(["B", "C", "D", "K", "Z"]).optional(),
  instantaneous_A: z.number().positive().max(100000).optional(),
  breaking_kA: z.number().positive().max(200).optional(),
  thermal_delay_s: z.number().positive().max(600).optional(),
});

const CircuitInput = z.object({
  circuitId: z.string().min(1).max(40),
  current_A: z.number().positive().max(5000),
  length_m: z.number().positive().max(3000),
  cable_mm2: z.number().positive().max(1000),
  voltage_V: z.number().positive().max(30000).optional(),
  cosphi: z.number().gt(0).max(1).optional(),
  limit_pct: z.number().gt(0).max(20).optional(),
  installationMethod: z.enum(["A1", "A2", "B1", "B2", "C", "D", "E", "F"]).optional(),
  insulation: z.enum(["PVC", "EPR", "XLPE"]).optional(),
  ambientTemp_C: z.number().min(10).max(60).optional(),
  groupedCircuits: z.number().int().min(1).max(50).optional(),
  breaker_A: z.number().positive().max(6300).optional(),
  phases: z.union([z.literal(1), z.literal(2), z.literal(3)]).optional(),
  reactance_mOhm_per_m: z.number().min(0).max(5).optional(),
});

const MotorStartInput = z.object({
  motorId: z.string().min(1).max(40),
  In_A: z.number().positive().max(5000),
  Istart_A: z.number().positive().max(50000),
  duration_s: z.number().positive().max(120),
  tripClass: z.enum(["10A", "10", "20", "30"]).optional(),
  relaySetting_A: z.number().positive().max(5000).optional(),
});

export const StudyInput = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("short_circuit"),
    transformer: TransformerInput,
    voltage_V: z.number().positive().max(30000).optional(),
    earthing: EarthingInput.optional(),
    devices: z.array(ProtectionInput).max(50).default([]),
  }),
  z.object({
    kind: z.literal("selectivity"),
    upstream: ProtectionInput,
    downstream: ProtectionInput,
    faultCurrent_A: z.number().positive().max(1000000),
  }),
  z.object({
    kind: z.literal("arc_flash"),
    ik_kA: z.number().positive().max(200),
    clearingTime_s: z.number().positive().max(10).optional(),
    workingDistance_mm: z.number().positive().max(2000).optional(),
    electrodeGap_mm: z.number().positive().max(200).optional(),
    configuration: z.enum(["VB", "VC", "VD", "HA", "HB", "HC"]).optional(),
    voltage_kV: z.number().positive().max(15).optional(),
    equipment: z.enum(["switchgear", "panel", "cable", "open_air"]).optional(),
    grounded: z.boolean().optional(),
  }),
  z.object({
    kind: z.literal("thermal"),
    motors: z.array(MotorStartInput).min(1).max(50),
  }),
  z.object({
    kind: z.literal("voltage_drop"),
    circuits: z.array(CircuitInput).min(1).max(100),
  }),
]);

export type StudyInputT = z.infer<typeof StudyInput>;
export type StudyKind = StudyInputT["kind"];

export const STANDARD_BY_KIND: Record<StudyKind, string> = {
  short_circuit: "IEC_60909",
  selectivity: "IEC_60947",
  arc_flash: "IEEE_1584",
  thermal: "IEC_60947-4-1",
  voltage_drop: "NBR_5410",
};

export interface ComputedStudy {
  simulationType: StudyKind;
  standard: string;
  results: ElectricalStudyResults;
  warnings: string[];
}

export function computeElectricalStudy(study: StudyInputT): ComputedStudy {
  const warnings: string[] = [];
  switch (study.kind) {
    case "short_circuit": {
      const sc = shortCircuitIEC60909(study.transformer, {
        voltage_V: study.voltage_V,
        earthing: study.earthing,
      });
      // Só verifica quem tem Icu informado — não presume capacidade de catálogo.
      const withIcu = (study.devices as ProtectionDevice[]).filter((d) => d.breaking_kA);
      const capacity = checkBreakingCapacity(withIcu, sc.Ik3ph_kA);
      const noIcu = study.devices.length - withIcu.length;
      if (noIcu > 0) {
        warnings.push(
          `${noIcu} dispositivo(s) sem capacidade de interrupção (Icu) informada — ruptura pendente.`,
        );
      }
      for (const c of capacity) {
        if (!c.adequate) {
          warnings.push(
            `Dispositivo ${c.deviceId}: capacidade de interrupção ${c.breaking_kA} kA < curto disponível ${c.Ik_kA} kA (NBR 5410 §5.3.5.5).`,
          );
        }
      }
      if (!sc.Ik1ph_applicable && sc.Ik1ph_note) warnings.push(sc.Ik1ph_note);
      if (study.transformer.x_r_ratio === undefined) {
        warnings.push(
          `X/R ${sc.X_R} típico por potência (premissa) — informe o X/R de placa para o pico ip exato.`,
        );
      }
      warnings.push(
        "Premissas: rede a montante infinita e trafo sem fator KT (IEC 60909-0 §6.3.3, ≈ +2 %): confira com o estudo de rede completo.",
      );
      return {
        simulationType: "short_circuit",
        standard: STANDARD_BY_KIND.short_circuit,
        results: { shortCircuit: sc, breakingCapacity: capacity },
        warnings,
      };
    }
    case "selectivity": {
      const res = selectivityIEC60947(
        study.upstream as ProtectionDevice,
        study.downstream as ProtectionDevice,
        study.faultCurrent_A,
      );
      if (res.mode === "none") {
        warnings.push("Coordenação NÃO seletiva: o montante pode desligar junto com o jusante.");
      } else if (res.mode === "partial") {
        warnings.push(
          `Seletividade parcial até ${res.maxDiscriminatingCurrent_A} A — acima disso consulte a tabela do fabricante.`,
        );
      } else if (res.mode === "indeterminate") {
        warnings.push(
          "Seletividade indeterminada: informe a curva ou o ajuste instantâneo dos dois.",
        );
      }
      if (res.mode !== "none" && res.overloadRatio < 1.6) {
        warnings.push("Razão de In < 1,6: risco de desligamento conjunto na sobrecarga.");
      }
      return {
        simulationType: "selectivity",
        standard: STANDARD_BY_KIND.selectivity,
        results: { selectivity: res },
        warnings,
      };
    }
    case "arc_flash": {
      const res = arcFlashIEEE1584(study.ik_kA, {
        clearingTime_s: study.clearingTime_s,
        workingDistance_mm: study.workingDistance_mm,
        electrodeGap_mm: study.electrodeGap_mm,
        configuration: study.configuration,
        voltage_kV: study.voltage_kV,
        equipment: study.equipment,
        grounded: study.grounded,
      });
      if (arcEnergyExceedsPpe(res.incidentEnergy_cal_cm2)) {
        warnings.push(
          `Energia incidente ${res.incidentEnergy_cal_cm2} cal/cm² acima de 40 cal/cm²: nenhuma categoria de EPI protege — trabalhe desenergizado (NR-10).`,
        );
      } else if (res.ppe_category >= 3) {
        warnings.push(
          `Energia incidente ${res.incidentEnergy_cal_cm2} cal/cm² exige EPI categoria ${res.ppe_category} (NR-10 / NFPA 70E).`,
        );
      }
      if (!res.withinModelRange) {
        warnings.push(
          "Fora da faixa de validade do modelo IEEE 1584-2002 para BT (0,208–1 kV; 0,7–106 kA).",
        );
      }
      warnings.push(
        "IEEE 1584-2002 pede também o cálculo a 85 % da corrente de arco com o tempo correspondente da proteção — use o maior valor.",
      );
      return {
        simulationType: "arc_flash",
        standard: STANDARD_BY_KIND.arc_flash,
        results: { arcFlash: res },
        warnings,
      };
    }
    case "thermal": {
      const motors = study.motors.map((m) =>
        motorStartThermal(m.motorId, m.In_A, m.Istart_A, m.duration_s, {
          tripClass: m.tripClass,
          relaySetting_A: m.relaySetting_A,
        }),
      );
      for (const m of motors) {
        if (m.tripRisk === "HIGH") {
          warnings.push(
            `Motor ${m.motorId}: o relé classe ${m.tripClass} pode disparar na partida (uso térmico ${m.thermalUsage_pct} %) — use classe mais lenta ou reduza a corrente/tempo de partida.`,
          );
        } else if (m.tripRisk === "MEDIUM") {
          warnings.push(
            `Motor ${m.motorId}: pouca margem no relé classe ${m.tripClass} (uso ${m.thermalUsage_pct} %); partida a quente pode disparar.`,
          );
        }
      }
      return {
        simulationType: "thermal",
        standard: STANDARD_BY_KIND.thermal,
        results: { motorStarts: motors },
        warnings,
      };
    }
    case "voltage_drop": {
      const circuits = study.circuits.map((c) =>
        voltageDropCircuit(c.circuitId, c.current_A, c.length_m, c.cable_mm2, {
          voltage_V: c.voltage_V,
          cosphi: c.cosphi,
          limit_pct: c.limit_pct,
          installationMethod: c.installationMethod,
          insulation: c.insulation,
          ambientTemp_C: c.ambientTemp_C,
          groupedCircuits: c.groupedCircuits,
          breaker_A: c.breaker_A,
          phases: c.phases,
          reactance_mOhm_per_m: c.reactance_mOhm_per_m,
        }),
      );
      for (const c of circuits) {
        if (!c.within_limit) {
          warnings.push(
            `Circuito ${c.circuitId}: queda de tensão ${c.voltage_drop_pct}% acima do limite ${c.limit_pct}% (NBR 5410 — seção recomendada ≥ ${c.recommended_cable_mm2} mm²).`,
          );
        }
        if (!c.thermal_adequate) {
          warnings.push(
            `Circuito ${c.circuitId}: capacidade térmica corrigida I'z = ${c.Iz_corrected_A} A insuficiente para I_b = ${c.current_A} A (NBR 5410 — seção recomendada ≥ ${c.recommended_cable_mm2} mm²).`,
          );
        }
      }
      return {
        simulationType: "voltage_drop",
        standard: STANDARD_BY_KIND.voltage_drop,
        results: { circuits },
        warnings,
      };
    }
    default: {
      const _exhaustive: never = study;
      throw new Error(`study_kind_unsupported:${JSON.stringify(_exhaustive)}`);
    }
  }
}

/** Linhas [grandeza, valor] para exibição e CSV. */
export function studyResultRows(results: ElectricalStudyResults): Array<[string, string]> {
  const rows: Array<[string, string]> = [];
  const sc = results.shortCircuit;
  if (sc) {
    rows.push(["I″k trifásico (máx.)", `${sc.Ik3ph_kA} kA`]);
    rows.push([
      "I″k fase-terra",
      sc.Ik1ph_applicable ? `${sc.Ik1ph_kA} kA` : "não aplicável ao esquema",
    ]);
    rows.push(["Pico ip = κ·√2·I″k", `${sc.ip_kA} kA`]);
    rows.push(["X/R", String(sc.X_R)]);
    rows.push(["Fator c", String(sc.c_factor)]);
    rows.push(["Z do trafo", `${sc.Z_transformer_ohm} Ω`]);
  }
  for (const c of results.breakingCapacity ?? []) {
    rows.push([
      `Interrupção ${c.deviceId}`,
      `${c.breaking_kA} kA vs ${c.Ik_kA} kA — ${c.adequate ? "OK" : "INSUFICIENTE"}`,
    ]);
  }
  const sel = results.selectivity;
  if (sel) {
    const modeLabel: Record<SelectivityResult["mode"], string> = {
      total: "Total",
      partial: "Parcial",
      none: "Nenhuma",
      indeterminate: "Indeterminada",
    };
    rows.push(["Seletividade", modeLabel[sel.mode]]);
    rows.push([
      "Limite Is",
      sel.maxDiscriminatingCurrent_A > 0 ? `${sel.maxDiscriminatingCurrent_A} A` : "—",
    ]);
    rows.push(["Razão In montante/jusante", String(sel.overloadRatio)]);
  }
  const af = results.arcFlash;
  if (af) {
    rows.push(["Corrente de arco", `${af.arcingCurrent_kA} kA`]);
    rows.push([
      "Energia incidente",
      `${af.incidentEnergy_cal_cm2} cal/cm² (${af.incidentEnergy_J_cm2} J/cm²)`,
    ]);
    rows.push([
      "Categoria de EPI",
      arcEnergyExceedsPpe(af.incidentEnergy_cal_cm2)
        ? "acima de 40 cal/cm² (nenhuma)"
        : String(af.ppe_category),
    ]);
    rows.push(["Limite de aproximação (1,2 cal/cm²)", `${af.arc_boundary_mm} mm`]);
  }
  for (const m of results.motorStarts ?? []) {
    rows.push([`${m.motorId} — Istart/Ir`, `${m.currentRatio} × por ${m.duration_s} s`]);
    rows.push([
      `${m.motorId} — relé classe ${m.tripClass}`,
      `uso térmico ${m.thermalUsage_pct} % (${m.tripRisk === "HIGH" ? "pode disparar" : m.tripRisk === "MEDIUM" ? "pouca margem" : "OK"})`,
    ]);
    rows.push([`${m.motorId} — I²t`, `${m.i2t_A2s} A²·s`]);
  }
  for (const c of results.circuits ?? []) {
    rows.push([
      `${c.circuitId} — ΔV`,
      `${c.voltage_drop_pct} % (${c.voltage_drop_V} V, limite ${c.limit_pct} %) — ${c.within_limit ? "OK" : "EXCEDE"}`,
    ]);
    rows.push([
      `${c.circuitId} — NBR 5410`,
      `I'z = ${c.Iz_corrected_A} A · seção mín. ${c.recommended_cable_mm2} mm² — ${c.thermal_adequate ? "OK" : "SUBDIMENSIONADO"}`,
    ]);
  }
  return rows;
}

/** Célula CSV protegida contra injeção de fórmula (=, +, -, @, tab, CR). */
export function csvCell(v: string): string {
  const guarded = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
  return `"${guarded.replace(/"/g, '""')}"`;
}

export function studyResultCsv(
  title: string,
  computed: Pick<ComputedStudy, "standard" | "results" | "warnings">,
  inputs: Array<[string, string]>,
): string {
  const lines = [
    [csvCell("Estudo"), csvCell(title)].join(";"),
    [csvCell("Norma"), csvCell(computed.standard)].join(";"),
    "",
    [csvCell("Entrada"), csvCell("Valor")].join(";"),
    ...inputs.map(([k, v]) => [csvCell(k), csvCell(v)].join(";")),
    "",
    [csvCell("Resultado"), csvCell("Valor")].join(";"),
    ...studyResultRows(computed.results).map(([k, v]) => [csvCell(k), csvCell(v)].join(";")),
    "",
    csvCell("Avisos e premissas"),
    ...computed.warnings.map((w) => csvCell(w)),
    "",
    csvCell(
      "Apoio de engenharia — não substitui projeto executivo nem laudo de profissional habilitado (NR-10).",
    ),
  ];
  return "\uFEFF" + lines.join("\r\n");
}
