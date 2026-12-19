import { describe, expect, it } from "vitest";
import { applyCommand } from "@/lib/diagram/commands";
import { createEmptyDoc, makeEdge, makeNode } from "@/lib/diagram/model";
import type { DiagramDoc, NodeParams } from "@/lib/diagram/schema";
import {
  buildAlignCommand,
  buildPasteCommand,
  copySelection,
  searchDiagramNodes,
} from "@/lib/diagram/editing-tools";

function baseDoc(): DiagramDoc {
  let doc = createEmptyDoc();
  const q = makeNode({
    id: "q1",
    sheet: "unifilar",
    position: { x: 100, y: 100 },
    label: "Q1",
    params: { kind: "breaker", in_A: 20, curve: "D", poles: 3, tag: "Q1" } as NodeParams,
  });
  const k = makeNode({
    id: "k1",
    sheet: "unifilar",
    position: { x: 100, y: 200 },
    label: "Contator do motor da bomba",
    params: { kind: "contactor", in_A: 18, coil_V: 24, tag: "K1" } as NodeParams,
  });
  const m = makeNode({
    id: "m1",
    sheet: "unifilar",
    position: { x: 300, y: 260 },
    label: "Bomba de recalque",
    params: {
      kind: "motor",
      power_kW: 7.5,
      voltage_V: 380,
      startMethod: "DOL",
      tag: "M1",
    } as NodeParams,
  });
  for (const n of [q, k, m]) doc = applyCommand(doc, { type: "AddNode", node: n });
  doc = applyCommand(doc, {
    type: "AddEdge",
    edge: makeEdge({
      id: "e1",
      sheet: "unifilar",
      source: "q1",
      target: "k1",
      kind: "power",
      cable: { section_mm2: 4, length_m: 30, insulation: "PVC", installation: "B1" },
    }),
  });
  doc = applyCommand(doc, {
    type: "AddEdge",
    edge: makeEdge({ id: "e2", sheet: "unifilar", source: "k1", target: "m1", kind: "power" }),
  });
  return doc;
}

describe("copiar/colar equipamentos", () => {
  it("copia só as ligações internas à seleção", () => {
    const clip = copySelection(baseDoc(), ["q1", "k1"]);
    expect(clip?.nodes.map((n) => n.id).sort()).toEqual(["k1", "q1"]);
    expect(clip?.edges.map((e) => e.id)).toEqual(["e1"]);
    expect(copySelection(baseDoc(), [])).toBeNull();
  });

  it("cola com ids e tags novos, rótulo preservado, sem copiar o comprimento do cabo", () => {
    const doc = baseDoc();
    const clip = copySelection(doc, ["q1", "k1"])!;
    const res = buildPasteCommand(doc, clip, { offset: { x: 40, y: 40 } })!;
    const after = applyCommand(doc, res.command);
    const pasted = res.nodeIds.map((id) => after.nodes[id]);
    expect(pasted).toHaveLength(2);
    const tags = pasted.map((n) => n.params.tag).sort();
    expect(tags).toEqual(["K2", "Q2"]);
    const q2 = pasted.find((n) => n.params.kind === "breaker")!;
    expect(q2.label).toBe("Q2"); // rótulo era a tag antiga → acompanha
    expect(q2.position).toEqual({ x: 140, y: 140 });
    expect((q2.params as { in_A: number }).in_A).toBe(20); // dado do usuário, não inventado
    const k2 = pasted.find((n) => n.params.kind === "contactor")!;
    expect(k2.label).toBe("Contator do motor da bomba");
    const newEdges = Object.values(after.edges).filter((e) => res.nodeIds.includes(e.source));
    expect(newEdges).toHaveLength(1);
    expect(newEdges[0].cable?.section_mm2).toBe(4);
    expect(newEdges[0].cable?.length_m).toBeUndefined();
    // original intacto
    expect(after.nodes.q1.params.tag).toBe("Q1");
    expect(after.edges.e1.cable?.length_m).toBe(30);
  });

  it("é um único comando reversível", () => {
    const doc = baseDoc();
    const res = buildPasteCommand(doc, copySelection(doc, ["m1"])!, { offset: { x: 0, y: 0 } })!;
    expect(res.command.type).toBe("Batch");
    expect(Object.keys(applyCommand(doc, res.command).nodes)).toHaveLength(4);
  });

  it("cola na folha pedida", () => {
    const doc = baseDoc();
    const res = buildPasteCommand(doc, copySelection(doc, ["m1"])!, {
      offset: { x: 0, y: 0 },
      page: "p2",
    })!;
    expect(applyCommand(doc, res.command).nodes[res.nodeIds[0]].page).toBe("p2");
  });
});

describe("alinhar/distribuir", () => {
  it("alinha à esquerda e é null quando nada muda", () => {
    const doc = baseDoc();
    const cmd = buildAlignCommand(doc, ["k1", "m1"], "left")!;
    const after = applyCommand(doc, cmd);
    expect(after.nodes.m1.position.x).toBe(100);
    expect(buildAlignCommand(after, ["k1", "m1"], "left")).toBeNull();
    expect(buildAlignCommand(doc, ["k1"], "left")).toBeNull();
  });

  it("distribui mantendo os extremos (3+)", () => {
    const doc = baseDoc();
    expect(buildAlignCommand(doc, ["q1", "k1"], "distributeY")).toBeNull();
    const after = applyCommand(doc, buildAlignCommand(doc, ["q1", "k1", "m1"], "distributeX")!);
    const xs = ["q1", "k1", "m1"].map((id) => after.nodes[id].position.x).sort((a, b) => a - b);
    expect(xs).toEqual([100, 200, 300]);
  });
});

describe("busca por tag", () => {
  it("prioriza tag exata, ignora acento e outra folha", () => {
    const doc = baseDoc();
    expect(searchDiagramNodes(doc, "unifilar", "k1")[0].id).toBe("k1");
    expect(searchDiagramNodes(doc, "unifilar", "-M1")[0].id).toBe("m1");
    expect(searchDiagramNodes(doc, "unifilar", "recalque").map((h) => h.id)).toEqual(["m1"]);
    expect(searchDiagramNodes(doc, "unifilar", "BOMBA").length).toBe(2);
    expect(searchDiagramNodes(doc, "multifilar", "k1")).toEqual([]);
    expect(searchDiagramNodes(doc, "unifilar", "  ")).toEqual([]);
  });
});

describe("integração com o histórico do editor", () => {
  it("colar e alinhar são desfeitos um de cada vez", async () => {
    const { useDiagramStore } = await import("@/lib/diagram/store");
    const st = useDiagramStore.getState();
    st.loadDoc(baseDoc());
    const doc0 = useDiagramStore.getState().doc;
    const res = buildPasteCommand(doc0, copySelection(doc0, ["q1", "k1", "m1"])!, {
      offset: { x: 40, y: 40 },
    })!;
    useDiagramStore.getState().dispatch(res.command);
    const after = useDiagramStore.getState().doc;
    useDiagramStore.getState().dispatch(buildAlignCommand(after, res.nodeIds, "left")!);
    useDiagramStore.getState().undo();
    expect(Object.keys(useDiagramStore.getState().doc.nodes)).toHaveLength(6);
    useDiagramStore.getState().undo();
    expect(Object.keys(useDiagramStore.getState().doc.nodes)).toHaveLength(3);
  });
});
