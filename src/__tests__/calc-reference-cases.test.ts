// P0-6 — Casos de referência do cálculo de rede (critério A2: desvio ≤ 5 %).
//
// Os valores esperados NÃO saem do código do app: foram calculados à mão, passo a
// passo, pelas fórmulas da IEC 60909-0 e da NBR 5410 (memorial completo em
// docs/VALIDACAO_CALCULOS_P0-6.md). Quando o engenheiro externo conferir o
// memorial, os números dele substituem os daqui e este teste continua sendo a
// trava contra regressão.
//
// Três instalações típicas:
//   A — QGBT simples, TN-S, cargas trifásica e monofásica;
//   B — CCM com três motores, TN-C-S, um ramal longo que NÃO secciona;
//   C — quadro em TT, um circuito com DR e outro sem.
import { describe, expect, it } from "vitest";
import type { DiagramDoc, DiagramEdge, DiagramNode } from "@/lib/diagram/schema";
import { analyzeNetwork } from "@/lib/diagram/connection/network-calculation";
import { sizeDiagramCables } from "@/lib/diagram/connection/cable-sizing";

/** Critério A2 da diretoria: desvio relativo máximo entre o app e o cálculo de referência. */
const A2_TOLERANCE = 0.05;

function expectWithin(actual: number | undefined, reference: number, what: string) {
  expect(actual, `${what}: sem valor calculado`).toBeDefined();
  const deviation = Math.abs((actual as number) - reference) / reference;
  expect(
    deviation,
    `${what}: app ${actual} × referência ${reference} (desvio ${(deviation * 100).toFixed(2)} %)`,
  ).toBeLessThanOrEqual(A2_TOLERANCE);
}

let y = 0;
const node = (id: string, params: DiagramNode["params"]): DiagramNode => ({
  id,
  sheet: "unifilar",
  position: { x: 400, y: (y += 100) },
  rotation: 0,
  label: id,
  params,
});
const edge = (
  id: string,
  source: string,
  target: string,
  circuitConfig: NonNullable<DiagramEdge["circuitConfig"]>,
  cable?: DiagramEdge["cable"],
): DiagramEdge => ({
  id,
  sheet: "unifilar",
  source,
  target,
  kind: "power",
  circuitConfig,
  ...(cable ? { cable } : {}),
});
const doc = (
  nodes: DiagramNode[],
  edges: DiagramEdge[],
  network: NonNullable<DiagramDoc["metadata"]["network"]>,
): DiagramDoc => ({
  version: 1,
  id: "ref",
  metadata: { title: "caso de referência", norms: ["NBR 5410"], network },
  sheets: ["unifilar"],
  nodes: Object.fromEntries(nodes.map((n) => [n.id, n])),
  edges: Object.fromEntries(edges.map((e) => [e.id, e])),
});
const transformer = (kVA: number, uk_pct: number) =>
  node("t1", {
    kind: "transformer",
    kVA,
    primary_V: 13800,
    secondary_V: 380,
    vector: "Dyn11",
    uk_pct,
    tag: "T1",
  });
const breaker = (id: string, in_A: number, curve: "B" | "C" | "D", poles = 3) =>
  node(id, { kind: "breaker", in_A, curve, poles, tag: id.toUpperCase() });

// ── Caso A — QGBT simples (TN-S) ───────────────────────────────────────────
function caseA(): DiagramDoc {
  return doc(
    [
      transformer(150, 3.5),
      breaker("q0", 250, "C"),
      node("w1", { kind: "busbar", current_A: 250, voltage_V: 380, tag: "W1" }),
      breaker("q1", 50, "C"),
      node("l1", { kind: "load", power_W: 22000, voltage_V: 380, fp: 0.92, tag: "L1" }),
      breaker("q2", 20, "B", 2),
      node("l2", { kind: "load", power_W: 3000, voltage_V: 220, fp: 1, tag: "L2" }),
    ],
    [
      edge("a1", "t1", "q0", "3F+N+PE", { section_mm2: 120, length_m: 10, insulation: "XLPE" }),
      edge("a2", "q0", "w1", "3F+N+PE"),
      edge("a3", "w1", "q1", "3F+PE"),
      edge("a4", "q1", "l1", "3F+PE", { section_mm2: 10, length_m: 45, insulation: "PVC" }),
      edge("a5", "w1", "q2", "F+N+PE"),
      edge("a6", "q2", "l2", "F+N+PE", { section_mm2: 2.5, length_m: 30, insulation: "PVC" }),
    ],
    { earthing: "TN-S", utilityScc_MVA: 250 },
  );
}

// ── Caso B — CCM com motores (TN-C-S) ─────────────────────────────────────
function caseB(): DiagramDoc {
  const feeder = (i: number, inQ: number, curve: "C" | "D", inF: number, kW: number, A: number) => [
    breaker(`q${i}`, inQ, curve),
    node(`k${i}`, { kind: "contactor", in_A: Math.max(9, Math.ceil(A * 1.2)), coil_V: 24 }),
    node(`f${i}`, { kind: "thermal_relay", in_A: inF, trip_class: "10A" }),
    node(`m${i}`, {
      kind: "motor",
      power_kW: kW,
      voltage_V: 380,
      current_A: A,
      startMethod: "DOL",
      tag: `M${i}`,
    }),
  ];
  const chain = (i: number, cable: DiagramEdge["cable"]) => [
    edge(`b${i}a`, "w1", `q${i}`, "3F+PE"),
    edge(`b${i}b`, `q${i}`, `k${i}`, "3F+PE"),
    edge(`b${i}c`, `k${i}`, `f${i}`, "3F+PE"),
    edge(`b${i}d`, `f${i}`, `m${i}`, "3F+PE", cable),
  ];
  return doc(
    [
      transformer(500, 5),
      breaker("q0", 800, "C"),
      node("w1", { kind: "ccm", columns: 1, cells: 3, tag: "CCM1" }),
      ...feeder(1, 80, "C", 70, 37, 68),
      ...feeder(2, 25, "D", 15, 7.5, 14.9),
      ...feeder(3, 10, "D", 6.5, 3, 6.3),
    ],
    [
      edge("b0", "t1", "q0", "3F+N+PE", { section_mm2: 240, length_m: 12, insulation: "XLPE" }),
      edge("b0w", "q0", "w1", "3F+N+PE"),
      ...chain(1, { section_mm2: 25, length_m: 60, insulation: "PVC" }),
      ...chain(2, { section_mm2: 4, length_m: 120, insulation: "PVC" }),
      ...chain(3, { section_mm2: 2.5, length_m: 15, insulation: "PVC" }),
    ],
    { earthing: "TN-C-S", utilityScc_MVA: 500 },
  );
}

// ── Caso C — quadro em TT com DR ───────────────────────────────────────────
function caseC(): DiagramDoc {
  return doc(
    [
      transformer(112.5, 3.5),
      breaker("q0", 160, "C"),
      node("w1", { kind: "busbar", current_A: 160, voltage_V: 380, tag: "W1" }),
      breaker("q1", 25, "C", 2),
      node("dr1", { kind: "rcd", in_A: 25, sensitivity_mA: 30, poles: 2, tag: "DR1" }),
      node("l1", { kind: "load", power_W: 5000, voltage_V: 220, fp: 0.92, tag: "L1" }),
      breaker("q2", 32, "C"),
      node("l2", { kind: "load", power_W: 15000, voltage_V: 380, fp: 0.92, tag: "L2" }),
    ],
    [
      edge("c1", "t1", "q0", "3F+N+PE", { section_mm2: 50, length_m: 20, insulation: "PVC" }),
      edge("c2", "q0", "w1", "3F+N+PE"),
      edge("c3", "w1", "q1", "F+N+PE"),
      edge("c4", "q1", "dr1", "F+N+PE"),
      edge("c5", "dr1", "l1", "F+N+PE", { section_mm2: 4, length_m: 35, insulation: "PVC" }),
      edge("c6", "w1", "q2", "3F+PE"),
      edge("c7", "q2", "l2", "3F+PE", { section_mm2: 6, length_m: 25, insulation: "PVC" }),
    ],
    { earthing: "TT" },
  );
}

const codesAt = (d: DiagramDoc, code: string) =>
  analyzeNetwork(d)
    .findings.filter((f) => f.code === code)
    .map((f) => f.nodeId ?? f.edgeId);

describe("Caso A — QGBT simples (TN-S, 150 kVA)", () => {
  const r = analyzeNetwork(caseA());

  it("curto máximo trifásico e mínimo fase-terra por ponto (memorial A.2–A.4)", () => {
    expectWithin(r.nodes.q0.Ik3max_kA, 6.798, "Ik3 máx. no QGBT");
    expectWithin(r.nodes.q0.Ik1min_kA, 5.393, "Ik1 mín. no QGBT");
    expectWithin(r.nodes.l1.Ik3max_kA, 2.515, "Ik3 máx. em L1");
    expectWithin(r.nodes.l1.Ik1min_kA, 0.793, "Ik1 mín. em L1");
    expectWithin(r.nodes.l2.Ik3max_kA, 1.094, "Ik3 máx. em L2");
    expectWithin(r.nodes.l2.Ik1min_kA, 0.314, "Ik1 mín. em L2");
  });

  it("queda de tensão total desde o transformador (memorial A.5)", () => {
    expectWithin(r.nodes.l1.dropTotal_pct, 1.365, "queda total em L1 (trifásico)");
    expectWithin(r.nodes.l2.dropTotal_pct, 2.682, "queda total em L2 (monofásico)");
  });

  it("corrente de projeto por circuito (memorial A.1)", () => {
    const rows = new Map(sizeDiagramCables(caseA()).rows.map((x) => [x.edgeId, x]));
    expectWithin(rows.get("a4")?.Ib_A, 36.33, "Ib de L1");
    expectWithin(rows.get("a6")?.Ib_A, 13.64, "Ib de L2");
    expectWithin(rows.get("a1")?.Ib_A, 49.97, "Ib do alimentador");
  });

  it("veredictos: seccionamento automático garantido; 2,5 mm² pede I²t do disjuntor", () => {
    expect(codesAt(caseA(), "AUTO_DISCONNECTION_FAIL")).toEqual([]);
    expect(codesAt(caseA(), "EARTHING_UNKNOWN")).toEqual([]);
    expect(codesAt(caseA(), "CABLE_THERMAL_LIMITING")).toEqual(["a6"]);
    expectWithin(r.edges.a6.withstand_s, 0.00179, "suportabilidade do cabo de L2");
  });
});

describe("Caso B — CCM com motores (TN-C-S, 500 kVA)", () => {
  const r = analyzeNetwork(caseB());

  it("curto por ponto (memorial B.2–B.4)", () => {
    expectWithin(r.nodes.w1.Ik3max_kA, 15.158, "Ik3 máx. no CCM");
    expectWithin(r.nodes.w1.Ik1min_kA, 11.359, "Ik1 mín. no CCM");
    expectWithin(r.nodes.m1.Ik3max_kA, 4.792, "Ik3 máx. em M1");
    expectWithin(r.nodes.m1.Ik1min_kA, 1.183, "Ik1 mín. em M1");
    expectWithin(r.nodes.m2.Ik3max_kA, 0.462, "Ik3 máx. em M2");
    expectWithin(r.nodes.m2.Ik1min_kA, 0.128, "Ik1 mín. em M2");
    expectWithin(r.nodes.m3.Ik3max_kA, 2.203, "Ik3 máx. em M3");
    expectWithin(r.nodes.m3.Ik1min_kA, 0.627, "Ik1 mín. em M3");
  });

  it("queda de tensão total (memorial B.5)", () => {
    expectWithin(r.nodes.m1.dropTotal_pct, 1.376, "queda total em M1");
    expectWithin(r.nodes.m2.dropTotal_pct, 3.671, "queda total em M2");
    expectWithin(r.nodes.m3.dropTotal_pct, 0.362, "queda total em M3");
  });

  it("veredicto: só o ramal de M2 (120 m, curva D) não secciona no tempo da norma", () => {
    // Ia = 20 × 25 A = 500 A > Ik1 mín. 128 A. M1: 800 A < 1,18 kA. M3: 200 A < 627 A.
    expect(codesAt(caseB(), "AUTO_DISCONNECTION_FAIL")).toEqual(["q2"]);
  });
});

describe("Caso C — quadro em TT (112,5 kVA, rede infinita)", () => {
  const r = analyzeNetwork(caseC());

  it("curto máximo por ponto (memorial C.2–C.3)", () => {
    expectWithin(r.nodes.w1.Ik3max_kA, 4.95, "Ik3 máx. no quadro");
    expectWithin(r.nodes.l1.Ik3max_kA, 1.366, "Ik3 máx. em L1");
    expectWithin(r.nodes.l2.Ik3max_kA, 2.357, "Ik3 máx. em L2");
  });

  it("no TT o curto mínimo fase-terra não é calculado (depende de RA/RB)", () => {
    for (const id of ["w1", "l1", "l2"]) expect(r.nodes[id].Ik1min_kA).toBeUndefined();
    expect(r.premises.some((p) => p.includes("Esquema TT"))).toBe(true);
  });

  it("queda de tensão total (memorial C.4)", () => {
    expectWithin(r.nodes.l1.dropTotal_pct, 3.665, "queda total em L1 (monofásico)");
    expectWithin(r.nodes.l2.dropTotal_pct, 1.013, "queda total em L2 (trifásico)");
  });

  it("veredicto: só o circuito sem DR é recusado", () => {
    expect(codesAt(caseC(), "TT_WITHOUT_RCD")).toEqual(["l2"]);
    expect(codesAt(caseC(), "AUTO_DISCONNECTION_FAIL")).toEqual([]);
  });
});
