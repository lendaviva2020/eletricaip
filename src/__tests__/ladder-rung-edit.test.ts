import { describe, expect, it } from "vitest";
import { newRung, ensureRungTopology, type LadderRung } from "@/lib/ladder/types";
import { SUPPORTED_LADDER_ELEMENTS, LADDER_ELEMENTS } from "@/lib/ladder/definitions";
import {
  addParallelBranch,
  cloneRung,
  createInstruction,
  findInstruction,
  insertInstruction,
  removeInstruction,
  updateInstruction,
} from "@/lib/ladder/rung-edit";
import { scanRungsPure, createScanState } from "@/lib/ladder/scan-core";
import { compileRungToST, compileRungToIL } from "@/lib/ladder/compiler";

const build = (...steps: Array<(r: LadderRung) => LadderRung>): LadderRung =>
  steps.reduce((r, f) => f(r), newRung(0));

const add =
  (kind: Parameters<typeof createInstruction>[0], patch: Record<string, unknown> = {}) =>
  (r: LadderRung): LadderRung => {
    const inst = { ...createInstruction(kind), ...patch };
    return insertInstruction(r, inst).rung;
  };

describe("Ladder — edição de redes sem dados inventados", () => {
  it("instrução nova nasce sem tag; preset vem da biblioteca", () => {
    expect(createInstruction("XIC").operand).toBe("");
    const ton = createInstruction("TON");
    expect(ton.operand).toBe("");
    expect(ton.preset).toBe(1000);
    const add = createInstruction("ADD");
    expect(add.params).toEqual({ IN1: "", IN2: "", OUT: "" });
    expect(createInstruction("CMP_GE").params).toEqual({ IN1: "", IN2: "" });
  });

  it("ids são únicos mesmo no mesmo milissegundo", () => {
    const ids = new Set(Array.from({ length: 200 }, () => createInstruction("XIC").id));
    expect(ids.size).toBe(200);
  });

  it("primeira bobina substitui a saída vazia padrão da rede nova", () => {
    const r = build(add("OTE", { operand: "K1" }));
    const outs = ensureRungTopology(r).outputs;
    expect(outs).toHaveLength(1);
    expect(outs[0].operand).toBe("K1");
  });

  it("biblioteca só oferece o que o scan executa (PID não executável fora)", () => {
    expect(LADDER_ELEMENTS.some((e) => e.id === "PID_COMPACT")).toBe(true);
    expect(SUPPORTED_LADDER_ELEMENTS.some((e) => e.id === "PID_COMPACT")).toBe(false);
    for (const id of [
      "CMP_EQ",
      "CMP_NE",
      "CMP_GT",
      "CMP_LT",
      "CMP_GE",
      "CMP_LE",
      "MOVE",
      "ADD",
      "SUB",
    ]) {
      expect(SUPPORTED_LADDER_ELEMENTS.some((e) => e.id === id)).toBe(true);
    }
  });

  it("selo: ramo paralelo em volta do contato de partida e simulação no scan", () => {
    let r = build(add("XIC", { operand: "PARTIDA" }), add("XIO", { operand: "PARADA" }));
    const partidaId = ensureRungTopology(r).rootBranch.items[0];
    expect(partidaId.type).toBe("instruction");
    if (partidaId.type !== "instruction") return;
    r = addParallelBranch(r, partidaId.instruction.id);
    const par = ensureRungTopology(r).rootBranch.items[0];
    expect(par.type).toBe("parallel");
    if (par.type !== "parallel") return;
    const sealId = par.branches[1].items[0];
    if (sealId.type !== "instruction") throw new Error("esperado contato");
    r = updateInstruction(r, sealId.instruction.id, { operand: "K1" });
    r = add("OTE", { operand: "K1" })(r);

    const state = createScanState();
    let tags: Record<string, boolean | number | string> = {
      PARTIDA: true,
      PARADA: false,
      K1: false,
    };
    tags = scanRungsPure([r], tags, state, 0).tags;
    expect(tags.K1).toBe(true);
    tags = scanRungsPure([r], { ...tags, PARTIDA: false }, state, 100).tags;
    expect(tags.K1).toBe(true); // selado
    tags = scanRungsPure([r], { ...tags, PARADA: true }, state, 200).tags;
    expect(tags.K1).toBe(false);
  });

  it("comparadores EQU/NEQ/GRT/LES/GEQ/LEQ executam no scan", () => {
    const cases: Array<[Parameters<typeof createInstruction>[0], number, number, boolean]> = [
      ["CMP_EQ", 5, 5, true],
      ["CMP_NE", 5, 5, false],
      ["CMP_GT", 6, 5, true],
      ["CMP_LT", 6, 5, false],
      ["CMP_GE", 5, 5, true],
      ["CMP_LE", 4, 5, true],
    ];
    for (const [kind, a, b, expected] of cases) {
      const r = build(
        add(kind, { params: { IN1: "NIVEL", IN2: String(b) } }),
        add("OTE", { operand: "Y" }),
      );
      const out = scanRungsPure([r], { NIVEL: a, Y: false }, createScanState(), 0).tags;
      expect(out.Y, kind).toBe(expected);
    }
  });

  it("MOV, ADD e SUB em série escrevem o destino só com a rede energizada", () => {
    const r = build(
      add("XIC", { operand: "HAB" }),
      add("ADD", { params: { IN1: "A", IN2: "B", OUT: "SOMA" } }),
      add("SUB", { params: { IN1: "SOMA", IN2: "2", OUT: "DIF" } }),
      add("MOVE", { params: { IN: "DIF", OUT: "COPIA" } }),
      add("OTE", { operand: "OK" }),
    );
    const off = scanRungsPure([r], { HAB: false, A: 3, B: 4 }, createScanState(), 0).tags;
    expect(off.SOMA).toBeUndefined();
    expect(off.OK).toBe(false);
    const on = scanRungsPure([r], { HAB: true, A: 3, B: 4 }, createScanState(), 0).tags;
    expect(on.SOMA).toBe(7);
    expect(on.DIF).toBe(5);
    expect(on.COPIA).toBe(5);
    expect(on.OK).toBe(true);

    const st = compileRungToST(r);
    expect(st).toContain("IF HAB THEN\n  SOMA := A + B;\nEND_IF;");
    expect(st).toContain("DIF := SOMA - 2;");
    expect(st).toContain("COPIA := DIF;");
    expect(st).toContain("OK := HAB;");
    const il = compileRungToIL(r);
    expect(il).toContain("LD    HAB");
    expect(il).not.toContain("LD    \n");
  });

  it("compilador ignora a bobina vazia e compila as ligadas", () => {
    const r = build(add("XIC", { operand: "S1" }));
    expect(compileRungToST(r)).toBe("// Sem bobina de saída");
    const r2 = add("OTL", { operand: "M1" })(r);
    expect(compileRungToST(r2)).toContain("M1 := TRUE");
  });

  it("duplicar/colar mantém a lógica completa com ids novos", () => {
    let r = build(add("XIC", { operand: "S1" }), add("TON", { operand: "T1" }));
    r = addParallelBranch(r);
    const c = cloneRung(r);
    expect(c.id).not.toBe(r.id);
    expect(c.source).toBeUndefined();
    const a = ensureRungTopology(r);
    const b = ensureRungTopology(c);
    expect(b.rootBranch.items).toHaveLength(a.rootBranch.items.length);
    expect(b.outputs[0].operand).toBe("T1");
    expect(b.outputs[0].id).not.toBe(a.outputs[0].id);
    const first = b.rootBranch.items[0];
    const orig = a.rootBranch.items[0];
    if (first.type !== "instruction" || orig.type !== "instruction") throw new Error();
    expect(first.instruction.id).not.toBe(orig.instruction.id);
    expect(findInstruction(r, first.instruction.id)).toBeNull();
  });

  it("excluir desfaz ramo paralelo que fica com um ramo só", () => {
    let r = build(add("XIC", { operand: "S1" }));
    const it0 = ensureRungTopology(r).rootBranch.items[0];
    if (it0.type !== "instruction") throw new Error();
    r = addParallelBranch(r, it0.instruction.id);
    const par = ensureRungTopology(r).rootBranch.items[0];
    if (par.type !== "parallel") throw new Error();
    const seal = par.branches[1].items[0];
    if (seal.type !== "instruction") throw new Error();
    r = removeInstruction(r, seal.instruction.id);
    const items = ensureRungTopology(r).rootBranch.items;
    expect(items).toHaveLength(1);
    expect(items[0].type).toBe("instruction");
  });

  it("editar pelo id não renomeia outra instrução com a mesma tag", () => {
    let r = build(add("XIC", { operand: "S1" }), add("XIO", { operand: "S1" }));
    const [a] = ensureRungTopology(r).rootBranch.items;
    if (a.type !== "instruction") throw new Error();
    r = updateInstruction(r, a.instruction.id, { operand: "S2" });
    const ops = ensureRungTopology(r).rootBranch.items.map((i) =>
      i.type === "instruction" ? i.instruction.operand : "",
    );
    expect(ops).toEqual(["S2", "S1"]);
  });
});
