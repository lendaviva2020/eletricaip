// Testes do motor de simulação elétrica de potência (puro/determinístico).
// Cobre IEC 60909 (curto-circuito), IEC 60947 (seletividade/ruptura),
// IEEE 1584 (arco elétrico), esforço térmico de partida e queda de tensão.
import { describe, expect, it } from "vitest";
import {
  arcFlashIEEE1584,
  breakingCapacity,
  checkBreakingCapacity,
  defaultInstantaneous,
  motorStartThermal,
  peakFactorK,
  ppeFromEnergy,
  selectivityIEC60947,
  shortCircuitIEC60909,
  typicalXR,
  voltageDropCircuit,
  voltageFactorC,
  voltageFactorCmin,
  arcEnergyExceedsPpe,
  zeroSequenceRatio,
  type ProtectionDevice,
} from "@/lib/electrical-sim";

const TRAFO_BT = { power_kVA: 750, secondary_V: 380, impedance_pct: 4.5, vector_group: "Dyn11" };

describe("fatores normativos IEC 60909", () => {
  it("usa cmáx = 1,10 em BT (tolerância +10 %) e em MT (IEC 60909-0 Tab. 1)", () => {
    expect(voltageFactorC(380)).toBe(1.1);
    expect(voltageFactorC(1000)).toBe(1.1);
    expect(voltageFactorC(13800)).toBe(1.1);
    expect(voltageFactorC(69000)).toBe(1.1);
  });

  it("usa cmín = 0,95 em BT e 1,00 em MT (IEC 60909-0 Tab. 1)", () => {
    expect(voltageFactorCmin(380)).toBe(0.95);
    expect(voltageFactorCmin(1000)).toBe(0.95);
    expect(voltageFactorCmin(13800)).toBe(1);
  });

  it("escolhe X/R típico pela faixa de potência", () => {
    expect(typicalXR(100)).toBe(3.5);
    expect(typicalXR(630)).toBe(3.5);
    expect(typicalXR(750)).toBe(6.5);
    expect(typicalXR(2500)).toBe(6.5);
    expect(typicalXR(3000)).toBe(10);
  });

  it("deriva o fator de pico k de forma monótona crescente com X/R", () => {
    expect(peakFactorK(1)).toBeLessThan(peakFactorK(5));
    expect(peakFactorK(5)).toBeLessThan(peakFactorK(10));
    // k tende a 2,0 quando X/R → ∞ (IEC 60909-0 eq. 25).
    expect(peakFactorK(1000)).toBeCloseTo(2, 2);
    // Guarda contra X/R ≤ 0 (não vira Infinity).
    expect(Number.isFinite(peakFactorK(0))).toBe(true);
  });

  it("usa k0 conservador por grupo vetorial", () => {
    expect(zeroSequenceRatio("Dyn11")).toBe(1.0);
    expect(zeroSequenceRatio("Yyn0")).toBe(4.0);
    expect(zeroSequenceRatio("Yn11")).toBe(1.5);
    // Grupo ausente assume Dyn11; grupo não reconhecido cai no fallback.
    expect(zeroSequenceRatio(undefined)).toBe(1.0);
    expect(zeroSequenceRatio("Zy")).toBe(1.2);
  });
});

describe("shortCircuitIEC60909", () => {
  it("calcula a corrente de curto coerente com a impedância do trafo", () => {
    const r = shortCircuitIEC60909(TRAFO_BT);

    // Ztr = (4,5/100)·380²/750kVA → 0,008664 Ω (Sn convertido para VA)
    expect(r.Z_transformer_ohm).toBeCloseTo(0.0087, 3);
    // Ik3 = 1,1·380/(√3·0,008664) ≈ 27,85 kA — valor de catálogo para
    // 750 kVA / 4,5% / 380 V.
    expect(r.Ik3ph_kA).toBeCloseTo(27.85, 1);
    // Pico da primeira meia-onda: k·√3·Ik, com k ≈ 1,64 para X/R = 6,5.
    expect(r.ip_kA).toBeGreaterThan(r.Ik3ph_kA * 2);
    expect(r.ip_kA).toBeLessThan(r.Ik3ph_kA * 4);
    expect(r.c_factor).toBe(1.1);
    expect(r.k0_ratio).toBe(1.0);
    expect(r.U_nom_V).toBe(380);
  });

  it("monofásico segue o k0 do grupo vetorial; TT e IT não têm Ik1 franco", () => {
    // Dyn11 tem k0 = 1 → Ik1 = Ik3 exatamente (3/(2+1)).
    const dyn = shortCircuitIEC60909(TRAFO_BT, { earthing: "TN-S" });
    expect(dyn.Ik1ph_kA).toBeCloseTo(dyn.Ik3ph_kA, 2);

    // Yyn0 tem k0 = 4 → Ik1 = Ik3/2.
    const yyn = shortCircuitIEC60909({ ...TRAFO_BT, vector_group: "Yyn0" });
    expect(yyn.Ik1ph_kA).toBeCloseTo(yyn.Ik3ph_kA / 2, 1);
    expect(yyn.Ik1ph_kA).toBeLessThan(dyn.Ik1ph_kA);

    expect(dyn.Ik1ph_applicable).toBe(true);

    // IT: a 1ª falta não fecha circuito franco (NBR 5410 §5.1.2.2.4.4); TT fecha
    // por RA + RB, que o estudo não conhece → não aplicável, nunca "metade".
    for (const earthing of ["IT", "TT"] as const) {
      const r = shortCircuitIEC60909(TRAFO_BT, { earthing });
      expect(r.Ik1ph_applicable).toBe(false);
      expect(r.Ik1ph_kA).toBe(0);
      expect(r.Ik1ph_note).toMatch(/NBR 5410/);
    }
  });

  it("é determinístico (mesma entrada → mesmo resultado)", () => {
    expect(shortCircuitIEC60909(TRAFO_BT)).toEqual(shortCircuitIEC60909(TRAFO_BT));
  });

  it("rejeita trafo com potência ou impedância inválida", () => {
    expect(() => shortCircuitIEC60909({ ...TRAFO_BT, power_kVA: 0 })).toThrow(
      "transformer_power_must_be_positive",
    );
    expect(() => shortCircuitIEC60909({ ...TRAFO_BT, impedance_pct: 0 })).toThrow(
      "transformer_impedance_out_of_range",
    );
    expect(() => shortCircuitIEC60909({ ...TRAFO_BT, impedance_pct: 40 })).toThrow(
      "transformer_impedance_out_of_range",
    );
  });
});

describe("ruptura de aparelhos (IEC 60947)", () => {
  it("assume 25 kA quando a capacidade não é informada", () => {
    expect(breakingCapacity({ id: "Q1", type: "MCB", rating_A: 40 })).toBe(25);
    expect(breakingCapacity({ id: "Q1", type: "ACB", rating_A: 630, breaking_kA: 50 })).toBe(50);
  });

  it("marca como inadequado quando a ruptura é menor que a corrente disponível", () => {
    const devices: ProtectionDevice[] = [
      { id: "Q1", type: "MCB", rating_A: 40, breaking_kA: 10 },
      { id: "Q2", type: "MCCB", rating_A: 250, breaking_kA: 36 },
    ];
    const checks = checkBreakingCapacity(devices, 20);
    expect(checks).toHaveLength(2);

    const q1 = checks.find((c) => c.deviceId === "Q1");
    const q2 = checks.find((c) => c.deviceId === "Q2");
    expect(q1?.adequate).toBe(false);
    expect(q1?.margin).toBe(-10);
    expect(q2?.adequate).toBe(true);
    expect(q2?.margin).toBe(16);
  });
});

describe("defaultInstantaneous", () => {
  it("aplica os multiplicadores de curva MCB", () => {
    expect(defaultInstantaneous({ id: "a", type: "MCB", rating_A: 16, curve: "B" })).toBe(48);
    expect(defaultInstantaneous({ id: "a", type: "MCB", rating_A: 16, curve: "C" })).toBe(80);
    expect(defaultInstantaneous({ id: "a", type: "MCB", rating_A: 16, curve: "D" })).toBe(160);
    expect(defaultInstantaneous({ id: "a", type: "MCB", rating_A: 16, curve: "K" })).toBe(128);
  });

  it("usa 8×In para MCCB/ACB/fusível e respeita valor explícito", () => {
    expect(defaultInstantaneous({ id: "a", type: "MCCB", rating_A: 100 })).toBe(800);
    expect(
      defaultInstantaneous({ id: "a", type: "MCCB", rating_A: 100, instantaneous_A: 1500 }),
    ).toBe(1500);
  });
});

describe("selectivityIEC60947", () => {
  const upstream: ProtectionDevice = {
    id: "Q1",
    type: "MCCB",
    rating_A: 250,
    instantaneous_A: 2000,
    thermal_delay_s: 30,
  };

  it("não seletiva quando a razão magnética é insuficiente", () => {
    const downstream: ProtectionDevice = {
      id: "Q2",
      type: "MCB",
      rating_A: 200,
      curve: "D",
      instantaneous_A: 2000,
      thermal_delay_s: 8,
    };
    const r = selectivityIEC60947(upstream, downstream, 5000);
    expect(r.mode).toBe("none");
    expect(r.selective).toBe(false);
    expect(r.maxDiscriminatingCurrent_A).toBe(0);
    expect(r.reasons.length).toBeGreaterThan(0);
  });

  it("seletiva total quando montante é bem mais robusto e defeito é moderado", () => {
    const downstream: ProtectionDevice = {
      id: "Q2",
      type: "MCB",
      rating_A: 40,
      curve: "C",
      instantaneous_A: 200,
      thermal_delay_s: 8,
    };
    const r = selectivityIEC60947(upstream, downstream, 1000);
    expect(r.mode).toBe("total");
    expect(r.selective).toBe(true);
    expect(r.upstreamId).toBe("Q1");
    expect(r.downstreamId).toBe("Q2");
  });

  it("parcial quando o curto no ponto passa do magnético mínimo do montante", () => {
    const downstream: ProtectionDevice = {
      id: "Q2",
      type: "MCB",
      rating_A: 40,
      curve: "C",
    };
    // Montante 2000 A ±20 % → Is = 1600 A; curto 5 kA > Is → parcial até 1600 A.
    const r = selectivityIEC60947(upstream, downstream, 5000);
    expect(r.mode).toBe("partial");
    expect(r.selective).toBe(true);
    expect(r.maxDiscriminatingCurrent_A).toBe(1600);
    expect(r.overloadRatio).toBe(6.25);
  });

  it("indeterminada quando o instantâneo do montante não é informado", () => {
    const r = selectivityIEC60947(
      { id: "Q1", type: "MCCB", rating_A: 250 },
      { id: "Q2", type: "MCB", rating_A: 40, curve: "C" },
      1000,
    );
    expect(r.mode).toBe("indeterminate");
    expect(r.selective).toBe(false);
  });

  it("nenhuma quando In do montante não supera a do jusante", () => {
    const r = selectivityIEC60947(
      { id: "Q1", type: "MCB", rating_A: 40, curve: "D" },
      { id: "Q2", type: "MCB", rating_A: 40, curve: "B" },
      300,
    );
    expect(r.mode).toBe("none");
  });
});

describe("arcFlashIEEE1584", () => {
  it("energia cresce com a corrente e com o tempo de corte", () => {
    const base = arcFlashIEEE1584(10);
    expect(arcFlashIEEE1584(20).incidentEnergy_cal_cm2).toBeGreaterThan(
      base.incidentEnergy_cal_cm2,
    );
    expect(arcFlashIEEE1584(10, { clearingTime_s: 1 }).incidentEnergy_cal_cm2).toBeGreaterThan(
      base.incidentEnergy_cal_cm2,
    );
  });

  it("usa 455 mm e 0,1 s como padrão IEEE 1584 (painel)", () => {
    const r = arcFlashIEEE1584(10);
    expect(r.workingDistance_mm).toBe(455);
    expect(r.clearingTime_s).toBe(0.1);
  });

  it("confere com o cálculo manual do modelo IEEE 1584-2002 (480 V, 10 kA, painel, 0,1 s)", () => {
    const r = arcFlashIEEE1584(10, { voltage_kV: 0.48, equipment: "panel", clearingTime_s: 0.1 });
    // lg Ia = 0,8168 → Ia ≈ 6,56 kA; lg En = 0,2425 → En ≈ 1,75 J/cm²;
    // E = 4,184·1,5·1,75·0,5·(610/455)^1,641 ≈ 8,9 J/cm² ≈ 2,1 cal/cm².
    expect(r.arcingCurrent_kA).toBeCloseTo(6.56, 1);
    expect(r.incidentEnergy_J_cm2).toBeGreaterThan(8.5);
    expect(r.incidentEnergy_J_cm2).toBeLessThan(9.3);
    expect(r.ppe_category).toBe(1);
    expect(r.withinModelRange).toBe(true);
  });

  it("energia baixa resulta em PPE 0 e limite de arco MENOR que a distância de trabalho", () => {
    const r = arcFlashIEEE1584(2, { clearingTime_s: 0.02, workingDistance_mm: 455 });
    expect(r.ppe_category).toBe(0);
    expect(r.arc_boundary_mm).toBeLessThan(455);
  });

  it("energia alta: limite de arco além da distância de trabalho", () => {
    const r = arcFlashIEEE1584(25, { clearingTime_s: 0.5, voltage_kV: 0.38 });
    expect(r.incidentEnergy_cal_cm2).toBeGreaterThan(1.2);
    expect(r.arc_boundary_mm).toBeGreaterThan(455);
  });

  it("esquema isolado (IT) dá energia maior que o aterrado (K2 = 0)", () => {
    expect(arcFlashIEEE1584(10, { grounded: false }).incidentEnergy_J_cm2).toBeGreaterThan(
      arcFlashIEEE1584(10).incidentEnergy_J_cm2,
    );
  });

  it("não explode com corrente zero (clamp em 0,1 kA)", () => {
    const r = arcFlashIEEE1584(0);
    expect(Number.isFinite(r.incidentEnergy_cal_cm2)).toBe(true);
    expect(r.incidentEnergy_cal_cm2).toBeGreaterThan(0);
  });
});

describe("ppeFromEnergy (NFPA 70E)", () => {
  it("categoria N atende energia ATÉ o ATPV mínimo (4/8/25/40 cal/cm²)", () => {
    expect(ppeFromEnergy(0)).toBe(0);
    expect(ppeFromEnergy(1.19)).toBe(0);
    expect(ppeFromEnergy(1.2)).toBe(1);
    expect(ppeFromEnergy(4)).toBe(1);
    expect(ppeFromEnergy(4.01)).toBe(2);
    expect(ppeFromEnergy(8)).toBe(2);
    expect(ppeFromEnergy(8.01)).toBe(3);
    expect(ppeFromEnergy(25)).toBe(3);
    expect(ppeFromEnergy(25.01)).toBe(4);
    expect(ppeFromEnergy(40)).toBe(4);
    expect(arcEnergyExceedsPpe(40)).toBe(false);
    expect(arcEnergyExceedsPpe(40.1)).toBe(true);
  });
});

describe("motorStartThermal (IEC 60947-4-1)", () => {
  it("I²t e razão de corrente da partida", () => {
    const r = motorStartThermal("M01", 11.6, 81, 3);
    expect(r.i2t_A2s).toBe(81 * 81 * 3);
    expect(r.currentRatio).toBeCloseTo(6.98, 1);
    expect(r.tripClass).toBe("10A");
    expect(r.relayMinTrip_s).toBe(2);
  });

  it("uso térmico = (Istart/Ir)²·t ÷ (7,2²·Tp,mín) — conferido à mão", () => {
    // (81/11,6)² = 48,76; 48,76·2 / (51,84·2) = 94,1 % → MEDIUM.
    const r = motorStartThermal("M01", 11.6, 81, 2);
    expect(r.thermalUsage_pct).toBeCloseTo(94.1, 0);
    expect(r.tripRisk).toBe("MEDIUM");
    // 3 s em classe 10A: 141 % → HIGH (o relé pode abrir na partida).
    expect(motorStartThermal("M01", 11.6, 81, 3).tripRisk).toBe("HIGH");
    // Mesma partida em classe 20 (Tp,mín 6 s): 47 % → LOW.
    expect(motorStartThermal("M01", 11.6, 81, 3, { tripClass: "20" }).tripRisk).toBe("LOW");
  });

  it("usa o ajuste Ir do relé quando informado", () => {
    const r = motorStartThermal("M01", 11.6, 81, 2, { relaySetting_A: 12.5 });
    expect(r.currentRatio).toBeCloseTo(6.48, 2);
    expect(r.thermalUsage_pct).toBeLessThan(motorStartThermal("M01", 11.6, 81, 2).thermalUsage_pct);
  });

  it("partida por inversor (1,3×In) fica muito abaixo do limite", () => {
    expect(motorStartThermal("M01", 11.6, 15, 3).tripRisk).toBe("LOW");
  });

  it("rejeita corrente nominal não positiva", () => {
    expect(() => motorStartThermal("M01", 0, 81, 5)).toThrow("nominal_current_must_be_positive");
  });
});

describe("voltageDropCircuit", () => {
  it("sinaliza excedência do limite NBR 5410", () => {
    const ok = voltageDropCircuit("C1", 11.6, 20, 4);
    // NBR 5410:2004 §6.2.7.2 — circuito terminal ≤ 4 %.
    expect(ok.limit_pct).toBe(4);
    expect(ok.within_limit).toBe(true);

    const bad = voltageDropCircuit("C2", 40, 250, 2.5);
    expect(bad.voltage_drop_pct).toBeGreaterThan(4);
    expect(bad.within_limit).toBe(false);
  });

  it("respeita limite customizado (3% em iluminação)", () => {
    const r = voltageDropCircuit("C3", 16, 60, 2.5, { limit_pct: 3 });
    expect(r.limit_pct).toBe(3);
    expect(r.within_limit).toBe(r.voltage_drop_pct <= 3);
  });
});
