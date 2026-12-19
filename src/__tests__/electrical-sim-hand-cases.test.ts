// Casos calculados À MÃO pelas normas (não pelo código) para o motor de estudos
// elétricos da Simulação. Cada valor esperado tem a conta no comentário.
import { describe, expect, it } from "vitest";
import {
  calculateCircuitFeederShortCircuit,
  magneticBand,
  motorStartThermal,
  selectivityIEC60947,
  shortCircuitIEC60909,
} from "@/lib/electrical-sim";
import {
  computeElectricalStudy,
  StudyInput,
  studyResultCsv,
} from "@/lib/simulation/electrical-study-compute";

describe("IEC 60909-0 — trafo 500 kVA / 380 V / uk 4,5 % / X/R 3,5", () => {
  const r = shortCircuitIEC60909(
    { power_kVA: 500, secondary_V: 380, impedance_pct: 4.5, vector_group: "Dyn11", x_r_ratio: 3.5 },
    { earthing: "TN-S" },
  );

  it("ZT = uk·UrT²/SrT = 0,045·380²/500 000 = 0,012996 Ω", () => {
    expect(r.Z_transformer_ohm).toBeCloseTo(0.012996, 5);
  });

  it("I″k3 = c·Un/(√3·Z) = 1,1·380/(√3·0,012996) = 18,57 kA", () => {
    expect(r.Ik3ph_kA).toBeGreaterThan(18.57 * 0.995);
    expect(r.Ik3ph_kA).toBeLessThan(18.57 * 1.005);
  });

  it("κ = 1,02 + 0,98·e^(−3/3,5) = 1,436; ip = κ·√2·I″k ≈ 37,7 kA", () => {
    expect(r.ip_kA).toBeGreaterThan(37.7 * 0.99);
    expect(r.ip_kA).toBeLessThan(37.7 * 1.01);
  });

  it("Dyn11 (Z0 ≈ Z1): I″k1 = 3·Ik3/(2+1) = Ik3", () => {
    expect(r.Ik1ph_kA).toBeCloseTo(r.Ik3ph_kA, 1);
  });
});

describe("IEC 60909-0 — média tensão 13,8 kV usa cmáx = 1,10", () => {
  it("1000 kVA / 13,8 kV / 6 %: Z = 0,06·13800²/1e6 = 11,43 Ω; Ik3 = 1,1·13800/(√3·11,43) = 0,767 kA", () => {
    const r = shortCircuitIEC60909({ power_kVA: 1000, secondary_V: 13800, impedance_pct: 6 });
    expect(r.c_factor).toBe(1.1);
    expect(r.Ik3ph_kA).toBeGreaterThan(0.767 * 0.99);
    expect(r.Ik3ph_kA).toBeLessThan(0.767 * 1.01);
  });
});

describe("Curto mínimo no fim do circuito — condutor a 160 °C (PVC)", () => {
  it("R(160 °C) = R20·[1 + 0,004·140] = 1,56·R20 (IEC 60909-0 eq. 34)", () => {
    const r = calculateCircuitFeederShortCircuit({
      length_m: 100,
      section_mm2: 10,
      insulation: "PVC",
      upstream_Ik3_kA: 20,
    });
    // R20 = 0,017241·100/10 = 0,17241 Ω = 172,41 mΩ.
    expect(r.R_cable_20C_mOhm).toBeCloseTo(172.41, 0);
    expect(r.R_cable_hot_mOhm / r.R_cable_20C_mOhm).toBeCloseTo(1.56, 2);
  });

  it("XLPE usa θe = 250 °C → fator 1,92", () => {
    const r = calculateCircuitFeederShortCircuit({
      length_m: 50,
      section_mm2: 16,
      insulation: "XLPE",
      upstream_Ik3_kA: 20,
    });
    expect(r.R_cable_hot_mOhm / r.R_cable_20C_mOhm).toBeCloseTo(1.92, 2);
  });
});

describe("Seletividade amperimétrica (IEC 60898-1 / 60947-2)", () => {
  it("faixas magnéticas: C 40 A = 200–400 A; D 63 A = 630–1260 A; ajuste 2000 A ±20 %", () => {
    expect(magneticBand({ id: "a", type: "MCB", rating_A: 40, curve: "C" })).toEqual([200, 400]);
    expect(magneticBand({ id: "a", type: "MCB", rating_A: 63, curve: "D" })).toEqual([630, 1260]);
    expect(magneticBand({ id: "a", type: "MCCB", rating_A: 250, instantaneous_A: 2000 })).toEqual([
      1600, 2400,
    ]);
    expect(magneticBand({ id: "a", type: "MCCB", rating_A: 250 })).toBeNull();
  });

  it("D 63 A sobre C 16 A: Is = 630 A > 160 A; curto 500 A → total; 2 kA → parcial até 630 A", () => {
    const up = { id: "Q1", type: "MCB" as const, rating_A: 63, curve: "D" as const };
    const down = { id: "Q2", type: "MCB" as const, rating_A: 16, curve: "C" as const };
    expect(selectivityIEC60947(up, down, 500).mode).toBe("total");
    const p = selectivityIEC60947(up, down, 2000);
    expect(p.mode).toBe("partial");
    expect(p.maxDiscriminatingCurrent_A).toBe(630);
  });

  it("C 32 A sobre B 20 A: razão 1,6; Is = 160 A > 100 A (B máx.) → parcial até 160 A", () => {
    const r = selectivityIEC60947(
      { id: "Q1", type: "MCB", rating_A: 32, curve: "C" },
      { id: "Q2", type: "MCB", rating_A: 20, curve: "B" },
      1000,
    );
    expect(r.overloadRatio).toBe(1.6);
    expect(r.mode).toBe("partial");
    expect(r.maxDiscriminatingCurrent_A).toBe(160);
  });

  it("B 25 A sobre D 16 A: Is = 75 A ≤ 160 A → nenhuma no curto", () => {
    const r = selectivityIEC60947(
      { id: "Q1", type: "MCB", rating_A: 25, curve: "B" },
      { id: "Q2", type: "MCB", rating_A: 16, curve: "D" },
      500,
    );
    expect(r.mode).toBe("none");
  });
});

describe("Partida × relé térmico (IEC 60947-4-1 Tab. 3)", () => {
  it("motor 30 A, Istart 6× por 8 s, classe 10: (6²·8)/(7,2²·4) = 288/207,36 = 138,9 % → HIGH", () => {
    const r = motorStartThermal("M1", 30, 180, 8, { tripClass: "10" });
    expect(r.thermalUsage_pct).toBeCloseTo(138.9, 0);
    expect(r.tripRisk).toBe("HIGH");
  });

  it("mesma partida em classe 30 (Tp,mín 9 s): 288/466,56 = 61,7 % → LOW", () => {
    const r = motorStartThermal("M1", 30, 180, 8, { tripClass: "30" });
    expect(r.thermalUsage_pct).toBeCloseTo(61.7, 0);
    expect(r.tripRisk).toBe("LOW");
  });
});

describe("Estudo completo (Zod + cálculo) e exportação CSV", () => {
  it("valida a entrada, calcula e declara premissas; ruptura sem Icu fica pendente", () => {
    const study = StudyInput.parse({
      kind: "short_circuit",
      transformer: { power_kVA: 500, secondary_V: 380, impedance_pct: 4.5 },
      earthing: "TT",
      devices: [{ id: "Q0", type: "MCCB", rating_A: 800 }],
    });
    const out = computeElectricalStudy(study);
    expect(out.results.shortCircuit?.Ik1ph_applicable).toBe(false);
    expect(out.results.breakingCapacity).toEqual([]);
    expect(out.warnings.join(" ")).toMatch(/Icu/);
    expect(out.warnings.join(" ")).toMatch(/X\/R/);
  });

  it("rejeita entrada fora da faixa (uk > 30 %)", () => {
    expect(
      StudyInput.safeParse({
        kind: "short_circuit",
        transformer: { power_kVA: 500, secondary_V: 380, impedance_pct: 45 },
      }).success,
    ).toBe(false);
  });

  it("CSV neutraliza fórmula vinda do rótulo", () => {
    const out = computeElectricalStudy(
      StudyInput.parse({
        kind: "thermal",
        motors: [{ motorId: "=HYPERLINK(1)", In_A: 10, Istart_A: 70, duration_s: 2 }],
      }),
    );
    const csv = studyResultCsv("=cmd", out, [["In (A)", "10"]]);
    expect(csv).not.toMatch(/(^|;|\n)=/);
  });
});
