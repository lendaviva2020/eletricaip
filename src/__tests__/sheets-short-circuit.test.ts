// P1-1: curto-circuito por barramento nas folhas (SVG/PDF), sem valor presumido.
import { describe, expect, it } from "vitest";
import type { DiagramDoc, DiagramEdge, DiagramNode } from "@/lib/diagram/schema";
import { analyzeNetwork, type NetworkReport } from "@/lib/diagram/connection/network-calculation";
import { diagramToSvg, shortCircuitLabelLines } from "@/lib/diagram/export-svg";
import { drawingPageSvg } from "@/lib/diagram/export-pages-pdf";

const n = (id: string, params: DiagramNode["params"], y: number): DiagramNode => ({
  id,
  sheet: "unifilar",
  position: { x: 400, y },
  rotation: 0,
  label: id,
  params,
});
const e = (id: string, s: string, t: string, cable?: DiagramEdge["cable"]): DiagramEdge => ({
  id,
  sheet: "unifilar",
  source: s,
  target: t,
  kind: "power",
  circuitConfig: "3F+N+PE",
  ...(cable ? { cable } : {}),
});

/** TR 150 kVA → Q0 → W1 (barramento) → Q1 → M1. */
function plant(): DiagramDoc {
  const nodes = [
    n(
      "tr",
      {
        kind: "transformer",
        kVA: 150,
        primary_V: 13800,
        secondary_V: 380,
        vector: "Dyn11",
        tag: "T1",
      },
      0,
    ),
    n("q0", { kind: "breaker", in_A: 250, curve: "C", poles: 3, tag: "Q0" }, 100),
    n("w1", { kind: "busbar", current_A: 250, voltage_V: 380, tag: "W1" }, 200),
    n("q1", { kind: "breaker", in_A: 40, curve: "D", poles: 3, tag: "Q1" }, 300),
    n("m1", { kind: "motor", power_kW: 15, voltage_V: 380, startMethod: "DOL", tag: "M1" }, 400),
  ];
  const edges = [
    e("e1", "tr", "q0", { section_mm2: 95, length_m: 5, insulation: "PVC" }),
    e("e2", "q0", "w1"),
    e("e3", "w1", "q1"),
    e("e4", "q1", "m1"),
  ];
  return {
    version: 1,
    id: "d",
    metadata: { title: "t", norms: ["NBR 5410"] },
    sheets: ["unifilar"],
    nodes: Object.fromEntries(nodes.map((x) => [x.id, x])),
    edges: Object.fromEntries(edges.map((x) => [x.id, x])),
  };
}

const report = (nodes: NetworkReport["nodes"]): NetworkReport => ({
  nodes,
  edges: {},
  findings: [],
  premises: [],
});

describe("etiqueta de curto por barramento", () => {
  it("mostra Ik3 máx. e Ik1 mín. calculados", () => {
    expect(
      shortCircuitLabelLines(
        report({ w1: { nodeId: "w1", Ik3max_kA: 5.2, Ik1min_kA: 3.1 } }),
        "w1",
      ),
    ).toEqual(["Ik3 máx. 5,2 kA", "Ik1 mín. 3,1 kA"]);
  });

  it("ponto indeterminado fica pendente, sem número", () => {
    const lines = shortCircuitLabelLines(
      report({ w1: { nodeId: "w1", blockedByEdgeId: "e9" } }),
      "w1",
    )!;
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/pendente/);
    expect(lines[0]).not.toMatch(/\d/);
  });

  it("sem resultado para o nó não desenha etiqueta", () => {
    expect(shortCircuitLabelLines(report({}), "w1")).toBeNull();
  });

  it("SVG só ganha a camada quando o cálculo é informado e só em barramento/CCM", () => {
    const d = plant();
    expect(diagramToSvg(d, "unifilar")).not.toContain('id="short-circuit"');
    const net = report({
      w1: { nodeId: "w1", Ik3max_kA: 5.2, Ik1min_kA: 3.1 },
      q1: { nodeId: "q1", Ik3max_kA: 5.2 },
    });
    const svg = diagramToSvg(d, "unifilar", "p1", { shortCircuit: net });
    const layer = /<g id="short-circuit"[^>]*>(.*?)<\/g>/s.exec(svg)?.[1] ?? "";
    expect(layer).toContain("Ik3 máx. 5,2 kA");
    // Q1 é disjuntor: o valor aparece uma vez só (do barramento).
    expect(layer.match(/Ik3 máx\./g)).toHaveLength(1);
  });

  it("folha de impressão do PDF usa o cálculo real do projeto", () => {
    const d = plant();
    const net = analyzeNetwork(d);
    const ik = net.nodes.w1.Ik3max_kA;
    expect(ik).toBeGreaterThan(0);
    const svg = drawingPageSvg(d, { sheet: "unifilar", pageId: "p1" }, net);
    expect(svg).toContain(
      `Ik3 máx. ${ik!.toLocaleString("pt-BR", { maximumFractionDigits: 2 })} kA`,
    );
    // Cores de impressão: contorno da etiqueta no branco do papel.
    expect(svg).not.toContain("#0b0f17");
  });

  it("multifilar não recebe etiqueta do cálculo do unifilar", () => {
    const d = plant();
    const svg = drawingPageSvg(d, { sheet: "multifilar", pageId: "p1" }, analyzeNetwork(d));
    expect(svg).not.toContain('id="short-circuit"');
  });
});
