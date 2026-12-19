import { describe, expect, it } from "vitest";
import {
  addConnection,
  addPage,
  checkConnection,
  computePinLiveValues,
  createCompactBlockNode,
  defaultStudioProgram,
  deleteConnections,
  deletePage,
  formatLiveValue,
  nextPageName,
  pasteClipboardIntoPage,
  copySelectionToClipboard,
  renamePage,
  setPageComment,
  updateNodeProperties,
} from "@/lib/compact-studio/editor";
import type { CompactProgramModel } from "@/lib/compact-studio/domain/types";

function base(): CompactProgramModel {
  const m = defaultStudioProgram();
  const i1 = createCompactBlockNode({
    id: "i1",
    pageId: "page-1",
    blockType: "INPUT_DI",
    instanceName: "I1",
  });
  const and = createCompactBlockNode({
    id: "a1",
    pageId: "page-1",
    blockType: "AND",
    instanceName: "AND1",
  });
  const q1 = createCompactBlockNode({
    id: "q1",
    pageId: "page-1",
    blockType: "OUTPUT_QO",
    instanceName: "Q1",
  });
  const ai = createCompactBlockNode({
    id: "ai1",
    pageId: "page-1",
    blockType: "INPUT_AI",
    instanceName: "AI1",
  });
  return {
    ...m,
    nodes: [i1, and, q1, ai],
    layout: {
      ...m.layout,
      fbd: {
        i1: { x: 0, y: 0 },
        a1: { x: 200, y: 0 },
        q1: { x: 400, y: 0 },
        ai1: { x: 0, y: 200 },
      },
    },
  };
}

describe("FB Electric Studio — edição de páginas", () => {
  it("cria página com nome livre e ordem seguinte", () => {
    const m = base();
    expect(nextPageName(m)).toBe("Página 2");
    const r = addPage(m, "p2");
    expect(r.ok && r.model.pages.map((p) => [p.name, p.order])).toEqual([
      ["Página 1", 0],
      ["Página 2", 1],
    ]);
  });

  it("renomeia recusando vazio e duplicado (sem diferenciar caixa)", () => {
    const r1 = addPage(base(), "p2", "Partidas");
    if (!r1.ok) throw new Error(r1.error);
    expect(renamePage(r1.model, "page-1", "  ").ok).toBe(false);
    expect(renamePage(r1.model, "page-1", "partidas").ok).toBe(false);
    const ok = renamePage(r1.model, "page-1", "Intertravamentos");
    expect(ok.ok && ok.model.pages[0]!.name).toBe("Intertravamentos");
  });

  it("guarda comentário da página sem caracteres de controle", () => {
    const r = setPageComment(base(), "page-1", "Bomba\u0007 principal\nselo");
    expect(r.ok && r.model.pages[0]!.description).toBe("Bomba principal\nselo");
  });

  it("exclui página com seus blocos, ligações e posições; nunca a última", () => {
    expect(deletePage(base(), "page-1").ok).toBe(false);
    const added = addPage(base(), "p2");
    if (!added.ok) throw new Error(added.error);
    const conn = addConnection(
      added.model,
      { fromNodeId: "i1", fromPortId: "out", toNodeId: "a1", toPortId: "in1" },
      "c1",
    );
    if (!conn.ok) throw new Error(conn.error);
    const r = deletePage(conn.model, "page-1");
    if (!r.ok) throw new Error(r.error);
    expect(r.model.pages.map((p) => [p.id, p.order])).toEqual([["p2", 0]]);
    expect(r.model.nodes).toHaveLength(0);
    expect(r.model.connections).toHaveLength(0);
    expect(Object.keys(r.model.layout.fbd)).toHaveLength(0);
  });
});

describe("FB Electric Studio — ligações validadas", () => {
  it("aceita saída BOOL → entrada BOOL", () => {
    const r = checkConnection(base(), {
      fromNodeId: "i1",
      fromPortId: "out",
      toNodeId: "a1",
      toPortId: "in1",
    });
    expect(r).toEqual({ ok: true, signalType: "BOOL" });
  });

  it("recusa tipos incompatíveis, laço no próprio bloco, entrada como origem e segundo driver", () => {
    const m = base();
    const typed = checkConnection(m, {
      fromNodeId: "ai1",
      fromPortId: "out",
      toNodeId: "a1",
      toPortId: "in1",
    });
    expect(typed.ok).toBe(false);
    expect(!typed.ok && typed.reason).toMatch(/incompat/i);
    expect(
      checkConnection(m, { fromNodeId: "a1", fromPortId: "out", toNodeId: "a1", toPortId: "in1" })
        .ok,
    ).toBe(false);
    expect(
      checkConnection(m, { fromNodeId: "a1", fromPortId: "in1", toNodeId: "q1", toPortId: "in" })
        .ok,
    ).toBe(false);
    const c = addConnection(
      m,
      { fromNodeId: "i1", fromPortId: "out", toNodeId: "a1", toPortId: "in1" },
      "c1",
    );
    if (!c.ok) throw new Error(c.error);
    const second = addConnection(
      c.model,
      { fromNodeId: "i1", fromPortId: "out", toNodeId: "a1", toPortId: "in1" },
      "c2",
    );
    expect(second.ok).toBe(false);
  });

  it("exclui ligações pelo id", () => {
    const c = addConnection(
      base(),
      { fromNodeId: "i1", fromPortId: "out", toNodeId: "a1", toPortId: "in1" },
      "c1",
    );
    if (!c.ok) throw new Error(c.error);
    expect(deleteConnections(c.model, ["c1"]).connections).toHaveLength(0);
  });
});

describe("FB Electric Studio — propriedades do bloco", () => {
  it("renomeia instância (único, identificador válido) e acompanha o endereço padrão", () => {
    const m = base();
    expect(updateNodeProperties(m, "i1", { instanceName: "AND1" }).ok).toBe(false);
    expect(updateNodeProperties(m, "i1", { instanceName: "1abc" }).ok).toBe(false);
    const r = updateNodeProperties(m, "i1", { instanceName: "S1_PARTIDA" });
    if (!r.ok) throw new Error(r.error);
    const n = r.model.nodes.find((x) => x.id === "i1")!;
    expect(n.instanceName).toBe("S1_PARTIDA");
    expect(n.params.address).toBe("S1_PARTIDA");
  });

  it("converte parâmetros no tipo existente e recusa texto em número", () => {
    const m = base();
    const ton = createCompactBlockNode({
      id: "t1",
      pageId: "page-1",
      blockType: "INPUT_DI",
      instanceName: "X",
      params: { PT_ms: 500, retentivo: false },
    });
    const mm = { ...m, nodes: [...m.nodes, ton] };
    const r = updateNodeProperties(mm, "t1", { params: { PT_ms: "1,5", retentivo: "sim" } });
    if (!r.ok) throw new Error(r.error);
    const n = r.model.nodes.find((x) => x.id === "t1")!;
    expect(n.params.PT_ms).toBe(1.5);
    expect(n.params.retentivo).toBe(true);
    expect(updateNodeProperties(mm, "t1", { params: { PT_ms: "abc" } }).ok).toBe(false);
    expect(updateNodeProperties(mm, "t1", { params: { inexistente: "1" } }).ok).toBe(false);
  });
});

describe("FB Electric Studio — monitoração online dos pinos", () => {
  it("entrada mostra o valor da saída que a alimenta; sem scan não inventa valor", () => {
    const c = addConnection(
      base(),
      { fromNodeId: "i1", fromPortId: "out", toNodeId: "a1", toPortId: "in1" },
      "c1",
    );
    if (!c.ok) throw new Error(c.error);
    expect(computePinLiveValues(c.model, null, "page-1")).toEqual({});
    const live = computePinLiveValues(
      c.model,
      { outputs: { i1: { OUT: true }, a1: { OUT: false } } },
      "page-1",
    );
    expect(live.i1!.outputs.out).toBe(true);
    expect(live.a1!.inputs.in1).toBe(true);
    expect(live.a1!.inputs.in2).toBeUndefined();
    expect(live.a1!.outputs.out).toBe(false);
  });

  it("formata valores", () => {
    expect(formatLiveValue(true)).toBe("1");
    expect(formatLiveValue(3.14159)).toBe("3.14");
    expect(formatLiveValue(7)).toBe("7");
  });
});

describe("FB Electric Studio — colar", () => {
  it("colar duas vezes não repete nome de instância", () => {
    const m = base();
    const clip = copySelectionToClipboard(m, ["i1"], "FBD");
    const once = pasteClipboardIntoPage(m, clip, "page-1", "FBD", "p1").model;
    const twice = pasteClipboardIntoPage(once, clip, "page-1", "FBD", "p2").model;
    const names = twice.nodes.map((n) => n.instanceName.toUpperCase());
    expect(new Set(names).size).toBe(names.length);
  });
});

describe("FB Electric Studio — posição de bloco novo", () => {
  it("não sobrepõe blocos existentes", async () => {
    const { findFreeBlockPosition } = await import("@/lib/compact-studio/editor/fbd-editing");
    const m = base();
    const p = findFreeBlockPosition(m, "page-1", { x: 0, y: 0 });
    for (const o of Object.values(m.layout.fbd)) {
      expect(Math.abs(o.x - p.x) >= 190 || Math.abs(o.y - p.y) >= 130).toBe(true);
    }
    expect(findFreeBlockPosition(m, "page-1", { x: 1000, y: 1000 })).toEqual({ x: 1000, y: 1000 });
  });
});
