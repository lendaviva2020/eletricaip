// Motor de simulação elétrica de potência — curto-circuito, seletividade,
// arco elétrico e esforço térmico de partida.
//
// Puro e determinístico (sem I/O, sem Math.random, sem Date.now). Todos os
// valores derivam de fórmulas normativas documentadas. Nada aqui atesta
// aptidão para operação: os resultados são apoio de engenharia e precisam
// ser conferidos por profissional habilitado (Termos §10).
//
// Referências:
// - IEC 60909-0: curto-circuito em redes de corrente alternada (c, ip, Ztr).
// - IEC 60947-1 / 60947-4-5: coordenação e seletividade de aparelhagem.
// - IEEE 1584.1 / 1584-2002: energia incidente de arco elétrico.
// - NBR 5410: dimensionamento de condutores (Tabelas 36, 37, 38, 40, 41, 42)
//   e queda de tensão com impedância complexa (motor unificado em electrical-calc).

import {
  ampacityIz,
  calcVoltageDrop,
  conductorThermalConstantK,
  correctedAmpacityIz,
  groupingFactorKg,
  minCommercialSectionShortCircuit,
  pickBreaker_A,
  pickCable_mm2,
  sizeConductorNBR5410,
  temperatureFactorKt,
  verifyOverloadCoordination,
  verifyThermalWithstandI2t,
  voltageDrop_pct,
  type AmpacityOptions,
  type CableSection_mm2,
  type CableSizingOptions,
  type CableSizingResult,
  type ConductorMaterial,
  type InstallationMethod,
  type InsulationType,
  type LoadedConductors,
  type OverloadCoordinationResult,
  type ThermalWithstandParams,
  type ThermalWithstandResult,
  type VoltageDropCalcResult,
  type VoltageDropOptions,
} from "@/lib/electrical-calc";

export {
  ampacityIz,
  calcVoltageDrop,
  conductorThermalConstantK,
  correctedAmpacityIz,
  groupingFactorKg,
  minCommercialSectionShortCircuit,
  pickBreaker_A,
  pickCable_mm2,
  sizeConductorNBR5410,
  temperatureFactorKt,
  verifyOverloadCoordination,
  verifyThermalWithstandI2t,
  voltageDrop_pct,
  type AmpacityOptions,
  type CableSection_mm2,
  type CableSizingOptions,
  type CableSizingResult,
  type ConductorMaterial,
  type InstallationMethod,
  type InsulationType,
  type LoadedConductors,
  type OverloadCoordinationResult,
  type ThermalWithstandParams,
  type ThermalWithstandResult,
  type VoltageDropCalcResult,
  type VoltageDropOptions,
};

const SQRT3 = Math.sqrt(3);
/** √2 — converte valor eficaz (rms) em valor de crista (IEC 60909-0 eq. 54: ip = κ·√2·I″k). */
const SQRT2 = Math.SQRT2;

export interface TransformerSpec {
  power_kVA: number;
  secondary_V: number; // tensão nominal de serviço (linha)
  impedance_pct: number; // Uk (%) nominal
  vector_group?: string; // ex.: "Dyn11", "Yyn0"
  /** Relação X/R do trafo. Se ausente, usa valor típico por potência. */
  x_r_ratio?: number;
}

export type EarthingSystem = "TN-S" | "TN-C" | "TN-C-S" | "TT" | "IT";

export interface ShortCircuitResult {
  /** Corrente de curtocircuito trifásica de symmetria (kA rms). */
  Ik3ph_kA: number;
  /**
   * Corrente inicial simétrica de curto fase-terra nos terminais do trafo (kA rms).
   * Só vale para TN (laço fechado pelo condutor de proteção). Em TT o laço passa
   * por RA + RB e em IT a 1ª falta não é limitada pelo trafo: `Ik1ph_applicable`
   * fica `false` e o valor é 0 (não calculável aqui — nunca presumido).
   */
  Ik1ph_kA: number;
  Ik1ph_applicable: boolean;
  /** Motivo quando `Ik1ph_applicable` é falso. */
  Ik1ph_note?: string;
  /** Corrente de pico da primeira meia-onda (kA). */
  ip_kA: number;
  /** Fator X/R da rede (equivalente do trafo). */
  X_R: number;
  /** Fator de tensão cmax da IEC 60909-0 Tab. 1 (1,10 em BT com tolerância +10 %; 1,10 em MT). */
  c_factor: number;
  /** Fator de curto monofásico Z0/Z1 derivado do grupo vetorial. */
  k0_ratio: number;
  U_nom_V: number;
  transformer_kVA: number;
  impedance_pct: number;
  /** Impedância do trafo em ohm (por fase). */
  Z_transformer_ohm: number;
}

/** Valores típicos de X/R por faixa de potência do trafo (IEC 60909, Anexo A). */
export function typicalXR(power_kVA: number): number {
  if (power_kVA <= 630) return 3.5;
  if (power_kVA <= 2500) return 6.5;
  return 10;
}

/**
 * Fator de sequência zero (Z0/Z1) aproximado por grupo vetorial.
 * Valores conservadores (quanto maior k0, menor a corrente monofásica).
 * Grupo ausente assume `Dyn11` (padrão de distribuição BT no Brasil).
 */
export function zeroSequenceRatio(vectorGroup?: string): number {
  const vg = (vectorGroup ?? "Dyn11").toUpperCase();
  if (vg.startsWith("DYN")) return 1.0; // estrela aterrada via delta → Z0 ≈ Z1
  if (vg.startsWith("YYN")) return 4.0; // estrela-estrela sem caminho zero-seq
  if (vg.startsWith("YN")) return 1.5;
  return 1.2; // padrão conservador
}

/**
 * Fator de tensão cmax (IEC 60909-0 Tab. 1), usado no curto MÁXIMO:
 * BT (Un ≤ 1 kV) com tolerância de +10 % → 1,10; MT/AT (Un > 1 kV) → 1,10.
 * (Versão anterior usava 1,05 em MT — esse é o cmax de BT com tolerância +6 %,
 * não o de MT; subestimava o curto de MT em 4,5 %.)
 */
export function voltageFactorC(_voltage_V: number): number {
  return 1.1;
}

/** Fator de tensão cmin (IEC 60909-0 Tab. 1) para o curto MÍNIMO: 0,95 em BT, 1,00 em MT. */
export function voltageFactorCmin(voltage_V: number): number {
  return voltage_V <= 1000 ? 0.95 : 1.0;
}

/**
 * Fator de pico k em função de X/R (IEC 60909-0 eq. 25, 50 Hz):
 * k = 1,02 + 0,98 · e^(−3/(X/R))
 */
export function peakFactorK(xr: number): number {
  const safeXr = Math.max(0.5, xr);
  return 1.02 + 0.98 * Math.exp(-3 / safeXr);
}

/**
 * Corrente de curto-circuito na barra secundária do transformador de
 * alimentação, conforme IEC 60909-0 simplificado para fonte via trafo.
 *
 * Ztr = (uk% / 100) · Un² / Sn ;  I''k3ph = c · Un / (√3 · Ztr)
 * I''k1ph = I''k3ph · 3 / (2 + k0)
 *
 * `Sn` entra em **VA** (a entrada é em kVA e é convertida aqui); usar kVA
 * direto superestima Z em 1000× e subestima Ik em 1000×.
 */
export function shortCircuitIEC60909(
  trafo: TransformerSpec,
  opts: { voltage_V?: number; earthing?: EarthingSystem } = {},
): ShortCircuitResult {
  const U = opts.voltage_V ?? trafo.secondary_V;
  const Sn = trafo.power_kVA;
  const uk = trafo.impedance_pct;
  if (Sn <= 0) throw new Error("transformer_power_must_be_positive");
  if (uk <= 0 || uk > 30) throw new Error("transformer_impedance_out_of_range");

  const c = voltageFactorC(U);
  // IEC 60909-0 eq. (7): ZT = ukr/100 · UrT²/SrT — com a tensão NOMINAL do trafo
  // (UrT), não a tensão do barramento; a tensão de serviço Un entra só no numerador.
  const UrT = trafo.secondary_V;
  const Z = ((uk / 100) * (UrT * UrT)) / (Sn * 1000); // ohm/fase (Sn em VA)
  const Ik3ph = (c * U) / (SQRT3 * Z); // A rms

  const k0 = zeroSequenceRatio(trafo.vector_group);
  // Fase-terra nos terminais (IEC 60909-0 eq. 52): I"k1 = √3·c·Un/|2Z1 + Z0| = Ik3·3/(2 + k0).
  // Só no TN o laço fecha pelo PE/PEN. TT (laço por RA + RB) e IT (1ª falta capacitiva)
  // não são limitados pelo trafo: não calculável aqui.
  const earthing = opts.earthing;
  const ik1Applicable = earthing !== "TT" && earthing !== "IT";
  const Ik1ph = ik1Applicable ? (Ik3ph * 3) / (2 + k0) : 0;

  const xr = trafo.x_r_ratio ?? typicalXR(Sn);
  // IEC 60909-0 §8.1: ip = κ · √2 · I''k (√2 = rms→crista; usar √3 superestimava ip em 22,5 %).
  const ip = peakFactorK(xr) * SQRT2 * Ik3ph;

  return {
    Ik3ph_kA: round2(Ik3ph / 1000),
    Ik1ph_kA: round2(Ik1ph / 1000),
    Ik1ph_applicable: ik1Applicable,
    Ik1ph_note: ik1Applicable
      ? undefined
      : earthing === "TT"
        ? "TT: a falta fase-terra fecha pela resistência de aterramento (RA + RB), não pelo trafo — proteção por DR (NBR 5410 §5.1.2.2.4.3)."
        : "IT: a 1ª falta não produz corrente significativa (só capacitiva); exige DSI e verificação da 2ª falta (NBR 5410 §5.1.2.2.4.4).",
    ip_kA: round2(ip / 1000),
    X_R: round2(xr),
    c_factor: c,
    k0_ratio: k0,
    U_nom_V: U,
    transformer_kVA: Sn,
    impedance_pct: uk,
    Z_transformer_ohm: round4(Z),
  };
}

// ---------------- Curto-circuito ao longo do alimentador / circuito (IEC 60909 / NBR 5410) ----------------

export interface CircuitFeederShortCircuitSpec {
  /** Comprimento do alimentador em metros. */
  length_m: number;
  /** Seção transversal do condutor (mm²). */
  section_mm2: CableSection_mm2;
  /** Material do condutor (cobre ou alumínio). Padrão: "copper". */
  material?: ConductorMaterial;
  /** Tipo de isolação do condutor. Padrão: "PVC". */
  insulation?: InsulationType;
  /** Tensão nominal entre fases em V. Padrão: 380 V. */
  voltage_V?: number;
  /** Número de fases (1, 2 ou 3). Padrão: 3. */
  phases?: 1 | 2 | 3;
  /** Corrente de curto trifásico no barramento a montante em kA rms. Padrão: 25 kA. */
  upstream_Ik3_kA?: number;
  /** Especificação do transformador a montante (se disponível, substitui upstream_Ik3_kA). */
  upstream_trafo?: TransformerSpec;
  /** Relação X/R da impedância a montante. Padrão: 3.0. */
  upstream_XR?: number;
  /** Tempo total de eliminação do defeito pela proteção (s). Padrão: 0.04 s (disparo instantâneo). */
  clearingTime_s?: number;
  /** Corrente nominal do disjuntor de proteção (A). */
  breaker_A?: number;
  /** Curva do disjuntor (B = 5×In, C = 10×In, D = 20×In). Padrão: "C". */
  breaker_curve?: "B" | "C" | "D";
}

export interface CircuitFeederShortCircuitResult {
  /** Corrente de curto-circuito trifásica simétrica máxima no final do circuito (kA rms). */
  Ik3_max_kA: number;
  /** Corrente de curto-circuito bifásica no final do circuito (kA rms). */
  Ik2_kA: number;
  /** Corrente de curto-circuito monofásica/fase-terra mínima no final do circuito (kA rms). */
  Ik1_min_kA: number;
  /** Corrente de pico no final do circuito (kA). */
  ip_kA: number;
  /** Impedância total no ponto de falta para curto máximo (mΩ). */
  Z_total_max_mOhm: number;
  /** Impedância total de loop para curto mínimo fase-neutro/terra (mΩ). */
  Z_loop_min_mOhm: number;
  /** Resistência do cabo a 20 °C (frio, máximo defeito) (mΩ). */
  R_cable_20C_mOhm: number;
  /** Resistência do cabo na temperatura final do curto (IEC 60909-0 eq. 34) — curto mínimo (mΩ). */
  R_cable_hot_mOhm: number;
  /** Reatância indutiva do cabo (mΩ). */
  X_cable_mOhm: number;
  /** Verificação de suportabilidade térmica adiabática I²t <= k²S² (NBR 5410 §5.3.5). */
  thermalWithstand: ThermalWithstandResult;
  /** Indica se a corrente de curto mínima Ik1_min é suficiente para o disparo magnético instantâneo. */
  magneticTripGuaranteed?: boolean;
  /** Corrente mínima necessária para disparo instantâneo da curva do disjuntor (A). */
  minMagneticTripCurrent_A?: number;
}

/**
 * Calcula a corrente de curto-circuito downstream no ponto da carga/terminal de um circuito,
 * considerando a impedância a montante e a impedância distribuída dos condutores (IEC 60909-0),
 * e verifica a suportabilidade térmica adiabática do cabo (NBR 5410 §5.3.5 / I²·t <= k²·S²).
 */
export function calculateCircuitFeederShortCircuit(
  spec: CircuitFeederShortCircuitSpec,
): CircuitFeederShortCircuitResult {
  const U = spec.voltage_V ?? 380;
  const phases = spec.phases ?? 3;
  const L = spec.length_m;
  const S = spec.section_mm2;
  const material = spec.material ?? "copper";
  const insulation = spec.insulation ?? "PVC";
  const t_clearing = spec.clearingTime_s ?? 0.04;

  // Resistividade a 20 °C (IEC 60228): cobre 0,017241; alumínio 0,028264 Ω·mm²/m.
  // Curto MÍNIMO: condutor na temperatura final do curto (IEC 60909-0 §5.3.1, eq. 34):
  // R = R20·[1 + 0,004·(θe − 20)], θe = 160 °C (PVC) / 250 °C (EPR/XLPE).
  // (Antes: 0,0178 rotulado "70 °C" para o cobre — na verdade ≈ 30 °C; o curto
  // mínimo ficava otimista e o seccionamento automático podia ser aprovado indevidamente.)
  const rho20 = material === "copper" ? 0.017241 : 0.028264;
  const thetaEnd = insulation === "PVC" ? 160 : 250;
  const rhoHot = rho20 * (1 + 0.004 * (thetaEnd - 20));
  const x_unit = 0.08e-3; // 0,08 mΩ/m = 0,08 × 10^-3 Ω/m

  // 1. Impedância a montante (R_up e X_up em ohm)
  let R_up = 0;
  let X_up = 0;
  let xr_up = spec.upstream_XR ?? 3.0;

  if (spec.upstream_trafo) {
    const trafoRes = shortCircuitIEC60909(spec.upstream_trafo, { voltage_V: U });
    const Z_tr = trafoRes.Z_transformer_ohm;
    xr_up = trafoRes.X_R;
    R_up = Z_tr / Math.sqrt(1 + xr_up * xr_up);
    X_up = R_up * xr_up;
  } else {
    const Ik_up_kA = spec.upstream_Ik3_kA ?? 25;
    const c_max = voltageFactorC(U);
    const Z_up = (c_max * U) / (SQRT3 * (Ik_up_kA * 1000));
    R_up = Z_up / Math.sqrt(1 + xr_up * xr_up);
    X_up = R_up * xr_up;
  }

  // 2. Impedância do cabo (em ohm)
  const R_c_20 = (rho20 * L) / S;
  const R_c_hot = (rhoHot * L) / S;
  const X_c = x_unit * L;

  // 3. Curto-Circuito Máximo Trifásico (Cabo a 20 °C, c = 1,10)
  const c_max = voltageFactorC(U);
  const R_tot_max = R_up + R_c_20;
  const X_tot_max = X_up + X_c;
  const Z_tot_max = Math.sqrt(R_tot_max * R_tot_max + X_tot_max * X_tot_max);

  const Ik3_max_A = (c_max * U) / (SQRT3 * Z_tot_max);
  const Ik2_A = (SQRT3 / 2) * Ik3_max_A;

  const xr_fault = X_tot_max / Math.max(1e-6, R_tot_max);
  const ip_A = peakFactorK(xr_fault) * SQRT2 * Ik3_max_A;

  // 4. Curto-Circuito Mínimo Fase-Neutro/Fase-Terra (Cabo quente, c_min = 0,95)
  // Impedância de loop: condutor de fase + condutor de retorno neutro/PE
  const c_min = voltageFactorCmin(U);
  const U_fase = U / SQRT3;
  const loopMultiplier = phases === 1 ? 2 : 2; // ida e volta no defeito fase-neutro/terra
  const R_loop = R_up + loopMultiplier * R_c_hot;
  const X_loop = X_up + loopMultiplier * X_c;
  const Z_loop = Math.sqrt(R_loop * R_loop + X_loop * X_loop);
  const Ik1_min_A = (c_min * U_fase) / Z_loop;

  // 5. Verificação Térmica I²t <= k²S² sob Ik3_max
  const thermalWithstand = verifyThermalWithstandI2t({
    section_mm2: S,
    material,
    insulation,
    faultCurrent_A: Ik3_max_A,
    clearingTime_s: t_clearing,
  });

  // 6. Verificação de Disparo Instantâneo Magnético
  let magneticTripGuaranteed: boolean | undefined;
  let minMagneticTripCurrent_A: number | undefined;

  if (spec.breaker_A !== undefined) {
    const curve = spec.breaker_curve ?? "C";
    const factor = curve === "B" ? 5 : curve === "D" ? 20 : 10;
    minMagneticTripCurrent_A = spec.breaker_A * factor;
    magneticTripGuaranteed = Ik1_min_A >= minMagneticTripCurrent_A;
  }

  return {
    Ik3_max_kA: round2(Ik3_max_A / 1000),
    Ik2_kA: round2(Ik2_A / 1000),
    Ik1_min_kA: round2(Ik1_min_A / 1000),
    ip_kA: round2(ip_A / 1000),
    Z_total_max_mOhm: round2(Z_tot_max * 1000),
    Z_loop_min_mOhm: round2(Z_loop * 1000),
    R_cable_20C_mOhm: round2(R_c_20 * 1000),
    R_cable_hot_mOhm: round2(R_c_hot * 1000),
    X_cable_mOhm: round2(X_c * 1000),
    thermalWithstand,
    magneticTripGuaranteed,
    minMagneticTripCurrent_A,
  };
}

// ---------------- Aparelhagem e seletividade (IEC 60947) ----------------

export type ProtectionKind =
  "MCB" | "MCCB" | "ACB" | "fuse" | "thermal_overload" | "motor_protection";

export interface ProtectionDevice {
  id: string;
  type: ProtectionKind;
  rating_A: number;
  curve?: "B" | "C" | "D" | "K" | "Z";
  /** Corrente instantânea (A). Ausente → assumida pela curva padrão. */
  instantaneous_A?: number;
  /** Capacidade de ruptura (kA). Ausente → assume 25 kA (comum em BT). */
  breaking_kA?: number;
  /** @deprecated Não é mais usado: a seletividade é amperimétrica (ver `selectivityIEC60947`). */
  thermal_delay_s?: number;
}

/** Fator instantâneo típico por curva MCB (IEC 60898 / 60947-2). */
export function defaultInstantaneous(device: ProtectionDevice): number {
  if (device.instantaneous_A) return device.instantaneous_A;
  switch (device.curve) {
    case "B":
      return device.rating_A * 3;
    case "C":
      return device.rating_A * 5;
    case "D":
      return device.rating_A * 10;
    case "K":
    case "Z":
      return device.rating_A * 8;
    default:
      break;
  }
  // MCCB/ACB/fusível: banda magnética típica 5…10×In → usa 8×In (conservador).
  return device.rating_A * 8;
}

export function breakingCapacity(device: ProtectionDevice): number {
  return device.breaking_kA ?? 25;
}

export interface CapacityCheck {
  deviceId: string;
  Ik_kA: number;
  breaking_kA: number;
  adequate: boolean;
  margin: number; // breaking − Ik (kA)
}

/** Verifica ruptura suficiente contra a corrente de curto disponível. */
export function checkBreakingCapacity(devices: ProtectionDevice[], Ik_kA: number): CapacityCheck[] {
  return devices.map((d) => {
    const b = breakingCapacity(d);
    return {
      deviceId: d.id,
      Ik_kA: round2(Ik_kA),
      breaking_kA: round2(b),
      adequate: b >= Ik_kA,
      margin: round2(b - Ik_kA),
    };
  });
}

export type SelectivityMode = "total" | "partial" | "none" | "indeterminate";

export interface SelectivityResult {
  upstreamId: string;
  downstreamId: string;
  mode: SelectivityMode;
  selective: boolean;
  /** Limite de seletividade Is (A): até essa corrente só o jusante atua. 0 = nenhuma no curto. */
  maxDiscriminatingCurrent_A: number;
  /** In(montante) / In(jusante). Abaixo de 1,6 a sobrecarga pode desligar os dois. */
  overloadRatio: number;
  reasons: string[];
}

/** Faixa do disparo magnético instantâneo [mínimo, máximo] em A, ou null se desconhecida. */
export function magneticBand(device: ProtectionDevice): [number, number] | null {
  if (device.instantaneous_A) {
    // IEC 60947-2 §8.3.3.1.2: tolerância de ±20 % sobre o ajuste do instantâneo.
    return [device.instantaneous_A * 0.8, device.instantaneous_A * 1.2];
  }
  // IEC 60898-1 Tab. 7 (MCB): B 3–5, C 5–10, D 10–20 × In; IEC 60947-2 (K 8–14, Z 2–3).
  const bands: Record<string, [number, number]> = {
    B: [3, 5],
    C: [5, 10],
    D: [10, 20],
    K: [8, 14],
    Z: [2, 3],
  };
  const b = device.curve ? bands[device.curve] : undefined;
  return b ? [device.rating_A * b[0], device.rating_A * b[1]] : null;
}

/** Relação mínima de correntes nominais para seletividade na sobrecarga (prática usual). */
export const SELECTIVITY_OVERLOAD_RATIO = 1.6;

/**
 * Seletividade amperimétrica entre dois dispositivos em série (método dos guias
 * de coordenação; mesmo critério do unifilar em `trip-curves.ts`):
 *
 * 1. In(montante) ≤ In(jusante) → nenhuma.
 * 2. Sobrecarga: exige In(montante) ≥ 1,6 × In(jusante) (aviso quando não).
 * 3. Curto: o montante não dispara instantaneamente abaixo do seu magnético
 *    MÍNIMO (Is). Se Is não supera o magnético mínimo do jusante, os dois
 *    podem disparar juntos → nenhuma no curto. Senão: curto no ponto ≤ Is →
 *    total; > Is → parcial até Is.
 * 4. Sem ajuste/curva do instantâneo (MCCB/ACB/fusível sem dado) → indeterminada.
 *
 * A seletividade definitiva acima de Is depende das tabelas do fabricante
 * (seletividade energética), que este cálculo não presume.
 */
export function selectivityIEC60947(
  upstream: ProtectionDevice,
  downstream: ProtectionDevice,
  faultCurrent_A: number,
): SelectivityResult {
  const reasons: string[] = [];
  const ratio = downstream.rating_A > 0 ? upstream.rating_A / downstream.rating_A : 0;
  const base = {
    upstreamId: upstream.id,
    downstreamId: downstream.id,
    overloadRatio: round2(ratio),
  };
  reasons.push(
    `In montante ${upstream.rating_A} A × jusante ${downstream.rating_A} A (razão ${round2(ratio)})`,
  );
  if (upstream.rating_A <= downstream.rating_A) {
    reasons.push("In do montante não é maior que o do jusante: sem seletividade.");
    return { ...base, mode: "none", selective: false, maxDiscriminatingCurrent_A: 0, reasons };
  }
  if (ratio < SELECTIVITY_OVERLOAD_RATIO) {
    reasons.push(
      `Razão < ${SELECTIVITY_OVERLOAD_RATIO}: na sobrecarga os dois podem desligar (faixas térmicas sobrepostas).`,
    );
  }
  const up = magneticBand(upstream);
  const down = magneticBand(downstream);
  if (!up || !down) {
    reasons.push(
      "Ajuste do disparo instantâneo não informado (curva B/C/D ou valor em A) — seletividade no curto indeterminada.",
    );
    return {
      ...base,
      mode: "indeterminate",
      selective: false,
      maxDiscriminatingCurrent_A: 0,
      reasons,
    };
  }
  const Is = up[0];
  reasons.push(
    `Magnético montante ${round1(up[0])}–${round1(up[1])} A; jusante ${round1(down[0])}–${round1(down[1])} A`,
  );
  if (Is <= down[0]) {
    reasons.push(
      "O magnético mínimo do montante não supera o do jusante: no curto os dois disparam.",
    );
    return { ...base, mode: "none", selective: false, maxDiscriminatingCurrent_A: 0, reasons };
  }
  const mode: SelectivityMode = faultCurrent_A <= Is ? "total" : "partial";
  reasons.push(
    mode === "total"
      ? `Curto no ponto ${round1(faultCurrent_A)} A ≤ Is ${round1(Is)} A: seletividade total.`
      : `Curto no ponto ${round1(faultCurrent_A)} A > Is ${round1(Is)} A: seletiva só até Is (confira a tabela do fabricante acima disso).`,
  );
  return { ...base, mode, selective: true, maxDiscriminatingCurrent_A: round1(Is), reasons };
}

// ---------------- Arco elétrico (IEEE 1584) ----------------

export type ElectrodeConfiguration = "VB" | "VC" | "VD" | "HA" | "HB" | "HC";

export interface ArcFlashResult {
  incidentEnergy_J_cm2: number;
  incidentEnergy_cal_cm2: number;
  /** Tempo de eliminação do arco usado (s). */
  clearingTime_s: number;
  /** Distância de trabalho (mm). */
  workingDistance_mm: number;
  ppe_category: 0 | 1 | 2 | 3 | 4;
  /** Limite de aproximação ao arco (energia = 1,2 cal/cm²), em mm. */
  arc_boundary_mm: number;
  /** Corrente de arco estimada (kA), IEEE 1584-2002 eq. (1). */
  arcingCurrent_kA: number;
  voltage_kV: number;
  /** Dentro da faixa de validade do modelo (0,208–1 kV; 0,7–106 kA). */
  withinModelRange: boolean;
}

/** Tipo de equipamento (IEEE 1584-2002 Tab. 3/4): gap típico, distância de trabalho e expoente x. */
export type ArcEquipmentClass = "switchgear" | "panel" | "cable" | "open_air";

export const ARC_EQUIPMENT_TYPICAL: Record<
  ArcEquipmentClass,
  { gap_mm: number; workingDistance_mm: number; distanceExponent: number; box: boolean }
> = {
  switchgear: { gap_mm: 32, workingDistance_mm: 610, distanceExponent: 1.473, box: true },
  panel: { gap_mm: 25, workingDistance_mm: 455, distanceExponent: 1.641, box: true },
  cable: { gap_mm: 13, workingDistance_mm: 455, distanceExponent: 2.0, box: true },
  open_air: { gap_mm: 32, workingDistance_mm: 455, distanceExponent: 2.0, box: false },
};

/** Energia no limite de aproximação: 1,2 cal/cm² = 5,0 J/cm² (queimadura de 2º grau). */
const ARC_BOUNDARY_J_CM2 = 5.0;
/** Fator de cálculo para tensões ≤ 1 kV (IEEE 1584-2002). */
const CF_LV = 1.5;

/**
 * Corrente de arco — IEEE 1584-2002 eq. (1), sistemas < 1 kV:
 * lg Ia = K + 0,662·lg Ibf + 0,0966·V + 0,000526·G + 0,5588·V·lg Ibf − 0,00304·G·lg Ibf
 * (K = −0,153 ao ar livre; −0,097 em invólucro).
 */
export function arcingCurrentIEEE1584(
  ibf_kA: number,
  voltage_kV: number,
  gap_mm: number,
  box: boolean,
): number {
  const lgIbf = Math.log10(Math.max(0.001, ibf_kA));
  const K = box ? -0.097 : -0.153;
  const lgIa =
    K +
    0.662 * lgIbf +
    0.0966 * voltage_kV +
    0.000526 * gap_mm +
    0.5588 * voltage_kV * lgIbf -
    0.00304 * gap_mm * lgIbf;
  return Math.pow(10, lgIa);
}

/**
 * Energia incidente de arco elétrico — modelo empírico IEEE 1584-2002 para BT
 * (tensão ≤ 1 kV):
 *
 *   lg En = K1 + K2 + 1,081·lg Ia + 0,0011·G           (normalizada: 0,2 s, 610 mm)
 *   E = 4,184 · Cf · En · (t / 0,2) · (610^x / D^x)    [J/cm²], Cf = 1,5
 *
 * K1 = −0,792 (ar livre) / −0,555 (invólucro); K2 = −0,113 (aterrado) / 0 (IT).
 * O resultado é o cálculo da norma com os parâmetros informados — gap, distância
 * e tempo precisam ser conferidos pelo engenheiro (estudo de arco formal).
 */
export function arcFlashIEEE1584(
  ik_kA: number,
  opts: {
    clearingTime_s?: number;
    workingDistance_mm?: number;
    electrodeGap_mm?: number;
    configuration?: ElectrodeConfiguration;
    equipment?: ArcEquipmentClass;
    voltage_kV?: number;
    grounded?: boolean;
  } = {},
): ArcFlashResult {
  const eq = ARC_EQUIPMENT_TYPICAL[opts.equipment ?? "panel"];
  const box = eq.box;
  const gap =
    opts.electrodeGap_mm ?? (opts.configuration ? defaultGap(opts.configuration) : eq.gap_mm);
  const D = opts.workingDistance_mm ?? eq.workingDistance_mm;
  const x = eq.distanceExponent;
  const t = opts.clearingTime_s ?? 0.1;
  const V = opts.voltage_kV ?? 0.38;
  const Ibf = Math.max(0.1, ik_kA);

  const Ia = arcingCurrentIEEE1584(Ibf, V, gap, box);
  const K1 = box ? -0.555 : -0.792;
  const K2 = opts.grounded === false ? 0 : -0.113;
  const lgEn = K1 + K2 + 1.081 * Math.log10(Ia) + 0.0011 * gap;
  const En = Math.pow(10, lgEn);
  const scaleT = CF_LV * 4.184 * En * (t / 0.2);
  const eJ = scaleT * Math.pow(610 / D, x);
  const eCal = eJ / 4.184;
  // Limite: distância em que E = 5,0 J/cm²  →  D_B = 610 · (scaleT / E_B)^(1/x).
  const boundary = 610 * Math.pow(scaleT / ARC_BOUNDARY_J_CM2, 1 / x);

  return {
    incidentEnergy_J_cm2: round2(eJ),
    incidentEnergy_cal_cm2: round2(eCal),
    clearingTime_s: t,
    workingDistance_mm: D,
    ppe_category: ppeFromEnergy(eCal),
    arc_boundary_mm: round0(boundary),
    arcingCurrent_kA: round2(Ia),
    voltage_kV: V,
    withinModelRange: V >= 0.208 && V <= 1 && ik_kA >= 0.7 && ik_kA <= 106,
  };
}

function defaultGap(config: ElectrodeConfiguration): number {
  return config.startsWith("H") ? 19 : 32;
}

/**
 * Categoria de EPI pela NFPA 70E (método da energia incidente): a vestimenta
 * da categoria N tem ATPV mínimo de 4/8/25/40 cal/cm² — atende energia ATÉ esse
 * valor (≤). Abaixo de 1,2 cal/cm² não há risco de queimadura de 2º grau (0).
 * Acima de 40 cal/cm² não há categoria: use `arcEnergyExceedsPpe` e desenergize.
 */
export function ppeFromEnergy(cal_cm2: number): 0 | 1 | 2 | 3 | 4 {
  if (cal_cm2 < 1.2) return 0;
  if (cal_cm2 <= 4) return 1;
  if (cal_cm2 <= 8) return 2;
  if (cal_cm2 <= 25) return 3;
  return 4;
}

/** Energia acima de 40 cal/cm²: nenhuma categoria de EPI da NFPA 70E protege. */
export function arcEnergyExceedsPpe(cal_cm2: number): boolean {
  return cal_cm2 > 40;
}

// ---------------- Esforço térmico de partida de motor ----------------

/** Classe de disparo do relé térmico (IEC 60947-4-1 Tab. 3). */
export type RelayTripClass = "10A" | "10" | "20" | "30";

/**
 * IEC 60947-4-1 Tab. 3: tempo de disparo Tp a 7,2 × Ir, a frio — [mínimo, máximo] em s.
 * Classe 10A: 2 < Tp ≤ 10; 10: 4 < Tp ≤ 10; 20: 6 < Tp ≤ 20; 30: 9 < Tp ≤ 30.
 */
export const RELAY_TRIP_CLASS_TP: Record<RelayTripClass, [number, number]> = {
  "10A": [2, 10],
  "10": [4, 10],
  "20": [6, 20],
  "30": [9, 30],
};

export function parseRelayTripClass(raw: string | undefined): RelayTripClass | undefined {
  const v = (raw ?? "").trim().toUpperCase();
  return v === "10A" || v === "10" || v === "20" || v === "30" ? v : undefined;
}

export interface MotorStartThermalResult {
  motorId: string;
  Istart_A: number;
  In_A: number;
  duration_s: number;
  /** Energia I²t da partida (A²·s). */
  i2t_A2s: number;
  /** Razão Istart/Ir usada na verificação (Ir = ajuste do relé; ausente = In). */
  currentRatio: number;
  tripClass: RelayTripClass;
  /** Tempo mínimo de disparo da classe a 7,2·Ir (s). */
  relayMinTrip_s: number;
  /**
   * Uso térmico da partida em relação ao disparo MAIS RÁPIDO permitido pela
   * classe: (Istart/Ir)²·t ÷ (7,2²·Tp,mín) × 100 %. ≥ 100 % = o relé pode
   * disparar durante a partida.
   */
  thermalUsage_pct: number;
  tripRisk: "LOW" | "MEDIUM" | "HIGH";
}

/**
 * Verifica se a partida passa pelo relé térmico sem disparo (IEC 60947-4-1).
 *
 * O relé de classe X garante NÃO disparar a 7,2·Ir antes de Tp,mín. Com a
 * imagem térmica a frio (I²t ≈ constante na região de partida), a partida com
 * Istart por t segundos equivale a (Istart/Ir)²·t; o limite é 7,2²·Tp,mín.
 * Uso ≥ 100 % → HIGH (pode disparar); ≥ 70 % → MEDIUM (pouca margem; partida
 * a quente reduz o tempo); senão LOW.
 *
 * (Versão anterior estimava "ΔT do enrolamento" com τ = 120 s e 60 °C fixos —
 * valores sem base normativa; substituída pela verificação de classe.)
 */
export function motorStartThermal(
  motorId: string,
  In_A: number,
  Istart_A: number,
  duration_s: number,
  opts: { tripClass?: RelayTripClass; relaySetting_A?: number } = {},
): MotorStartThermalResult {
  if (In_A <= 0) throw new Error("nominal_current_must_be_positive");
  const tripClass = opts.tripClass ?? "10A";
  const Ir = opts.relaySetting_A && opts.relaySetting_A > 0 ? opts.relaySetting_A : In_A;
  const ratio = Istart_A / Ir;
  const i2t = Istart_A * Istart_A * duration_s;
  const tpMin = RELAY_TRIP_CLASS_TP[tripClass][0];
  const usage = (ratio * ratio * duration_s) / (7.2 * 7.2 * tpMin);
  const tripRisk: MotorStartThermalResult["tripRisk"] =
    usage >= 1 ? "HIGH" : usage >= 0.7 ? "MEDIUM" : "LOW";

  return {
    motorId,
    In_A: round1(In_A),
    Istart_A: round1(Istart_A),
    duration_s: round1(duration_s),
    i2t_A2s: round0(i2t),
    currentRatio: round2(ratio),
    tripClass,
    relayMinTrip_s: tpMin,
    thermalUsage_pct: round1(usage * 100),
    tripRisk,
  };
}

// ---------------- Queda de tensão e dimensionamento NBR 5410 ----------------

export interface VoltageDropCircuitOptions extends VoltageDropOptions {
  voltage_V?: number;
  cosphi?: number;
  limit_pct?: number;
  installationMethod?: InstallationMethod;
  insulation?: InsulationType;
  loadedConductors?: LoadedConductors;
  ambientTemp_C?: number;
  groupedCircuits?: number;
  breaker_A?: number;
}

export interface VoltageDropResult {
  circuitId: string;
  length_m: number;
  current_A: number;
  cable_mm2: number;
  voltage_drop_V: number;
  voltage_drop_pct: number;
  resistance_ohm: number;
  reactance_ohm: number;
  /** NBR 5410:2004 §6.2.7.2: circuito terminal ≤ 4 % (limites totais de 5 %/7 % em §6.2.7.1). */
  limit_pct: number;
  within_limit: boolean;
  /** Capacidade de condução corrigida I'_z (A) segundo NBR 5410. */
  Iz_corrected_A: number;
  /** Atende I_b <= I'_z (e I_b <= I_n <= I'_z quando disjuntor informado). */
  thermal_adequate: boolean;
  /** Seção mínima recomendada (mm²) combinando critério térmico + queda de tensão. */
  recommended_cable_mm2: number;
}

export function voltageDropCircuit(
  circuitId: string,
  current_A: number,
  length_m: number,
  cable_mm2: number,
  opts: VoltageDropCircuitOptions = {},
): VoltageDropResult {
  const limit = opts.limit_pct ?? 4;
  const voltage_V = opts.voltage_V ?? 380;
  const cosphi = opts.cosphi ?? 0.86;
  const vd = calcVoltageDrop(current_A, length_m, cable_mm2, voltage_V, cosphi, {
    phases: opts.phases,
    reactance_mOhm_per_m: opts.reactance_mOhm_per_m,
    includeReactance: opts.includeReactance,
    rho_ohm_mm2_per_m: opts.rho_ohm_mm2_per_m,
  });

  const ampOpts: AmpacityOptions = {
    method: opts.installationMethod ?? "C",
    insulation: opts.insulation ?? "PVC",
    loadedConductors: opts.loadedConductors ?? (opts.phases && opts.phases < 3 ? 2 : 3),
    ambientTemp_C: opts.ambientTemp_C,
    groupedCircuits: opts.groupedCircuits ?? 1,
  };
  const IzCorrected = correctedAmpacityIz(cable_mm2, ampOpts);
  const thermalAdequate =
    opts.breaker_A !== undefined
      ? verifyOverloadCoordination(current_A, opts.breaker_A, IzCorrected).coordinated
      : current_A <= IzCorrected + 1e-6;

  const recommended = sizeConductorNBR5410(current_A, {
    ...ampOpts,
    breaker_A: opts.breaker_A,
    length_m,
    maxVoltageDrop_pct: limit,
    voltage_V,
    cosphi,
  }).section_mm2;

  return {
    circuitId,
    length_m,
    current_A: round1(current_A),
    cable_mm2,
    voltage_drop_V: vd.deltaV_V,
    voltage_drop_pct: vd.deltaV_pct,
    resistance_ohm: vd.resistance_ohm,
    reactance_ohm: vd.reactance_ohm,
    limit_pct: limit,
    within_limit: vd.deltaV_pct <= limit,
    Iz_corrected_A: IzCorrected,
    thermal_adequate: thermalAdequate,
    recommended_cable_mm2: recommended,
  };
}

// ---------------- utilitários ----------------

function round0(n: number) {
  return Math.round(n);
}
function round1(n: number) {
  return Math.round(n * 10) / 10;
}
function round2(n: number) {
  return Math.round(n * 100) / 100;
}
function round4(n: number) {
  return Math.round(n * 10000) / 10000;
}
