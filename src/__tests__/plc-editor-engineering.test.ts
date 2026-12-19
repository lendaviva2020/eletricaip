import { describe, expect, it, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import {
  HARDWARE_CATALOG,
  createDefaultPlcProject,
  normalizePlcProject,
  type PlcModule,
  type PlcProject,
  type PlcVariable,
} from "@/lib/plc/types";
import {
  autoAssignAddresses,
  computeRackIo,
  hardwareTotals,
  normalizeAddress,
  parseAddress,
} from "@/lib/plc/io-addressing";
import {
  isIecIdentifier,
  nextBlockNumber,
  parseInitialValue,
  validateBlocks,
  validateVariables,
} from "@/lib/plc/validation";
import { variableUsages } from "@/lib/plc/cross-reference";
import { mergeImportedVariables, parseVariablesCsv, variablesToCsv } from "@/lib/plc/variables-csv";
import { buildPlcOpenXml } from "@/lib/plc/plcopen-export";
import { usePlcStore } from "@/lib/plc/store";

function mod(
  id: string,
  catalogKey: string,
  category: PlcModule["category"],
  channels: number,
): PlcModule {
  return { id, catalogKey, category, label: id, description: "", slot: 0, channels, params: {} };
}

function v(name: string, extra: Partial<PlcVariable> = {}): PlcVariable {
  return {
    id: `id-${name}`,
    name,
    address: "",
    type: "BOOL",
    comment: "",
    retentive: false,
    ...extra,
  };
}

function project(modules: PlcModule[], variables: PlcVariable[] = []): PlcProject {
  const p = createDefaultPlcProject();
  return { ...p, rack: { ...p.rack, modules }, variables };
}

describe("catálogo e normalização", () => {
  it("catálogo não tem modelo de fabricante", () => {
    for (const d of HARDWARE_CATALOG) {
      expect(`${d.key} ${d.label} ${d.description}`).not.toMatch(
        /S7|Siemens|Rockwell|Schneider|1200|1500/i,
      );
    }
  });

  it("projeto antigo com chave/rótulo de fabricante vira genérico", () => {
    const p = project([{ ...mod("c", "cpu-s7-1214c", "cpu", 0), label: "CPU S7-1214C", slot: 7 }]);
    const n = normalizePlcProject(p);
    expect(n.rack.modules[0].catalogKey).toBe("cpu-compact-m");
    expect(n.rack.modules[0].label).toBe("CPU compacta M");
    expect(n.rack.modules[0].slot).toBe(1);
  });
});

describe("endereçamento de E/S", () => {
  it("lê e normaliza endereços IEC", () => {
    expect(normalizeAddress("%ix0.3")).toBe("%I0.3");
    expect(normalizeAddress("%QW2")).toBe("%QW2");
    expect(parseAddress("%I0")).toBeNull();
    expect(parseAddress("%IW0.1")).toBeNull();
    expect(parseAddress("%I0.8")).toBeNull();
  });

  it("CPU compacta tem E/S integradas antes dos módulos; cada módulo começa num byte novo", () => {
    const rack = project([
      mod("cpu", "cpu-compact-m", "cpu", 0),
      mod("di", "di-8x24v", "di", 8),
      mod("ai", "ai-4x12b", "ai", 4),
    ]).rack;
    const io = computeRackIo(rack);
    expect(io[0].ranges).toEqual(["%I0.0 – %I1.5", "%Q0.0 – %Q1.1", "%IW0 – %IW1"]);
    expect(io[1].ranges).toEqual(["%I2.0 – %I2.7"]);
    expect(io[2].ranges).toEqual(["%IW2 – %IW5"]);
    expect(hardwareTotals(rack)).toEqual({ di: 22, do: 10, ai: 6, ao: 0 });
  });

  it("auto-endereçamento usa o USO, pula endereços ocupados e deixa pendente sem canal", () => {
    const p = project(
      [mod("cpu", "cpu-modular", "cpu", 0), mod("di", "di-8x24v", "di", 8)],
      [
        v("A", { usage: "input" }),
        v("B", { usage: "input", address: "%I0.1" }),
        v("C", { usage: "output" }),
        v("D", { usage: "memory" }),
        v("E", { usage: "memory", type: "INT" }),
        v("F"),
      ],
    );
    const r = autoAssignAddresses(p);
    expect(r.assigned["id-A"]).toBe("%I0.0");
    expect(r.assigned["id-B"]).toBeUndefined();
    expect(r.assigned["id-D"]).toBe("%M0.0");
    expect(r.assigned["id-E"]).toBe("%MW1");
    const pend = Object.fromEntries(r.pending.map((x) => [x.name, x.reason]));
    expect(pend.C).toMatch(/sem canal DO/);
    expect(pend.F).toMatch(/uso não definido/);
  });
});

describe("verificação", () => {
  it("acusa nome inválido, duplicado, endereço duplicado, tipo × endereço e fora do hardware", () => {
    const p = project(
      [mod("cpu", "cpu-modular", "cpu", 0), mod("di", "di-8x24v", "di", 8)],
      [
        v("1X"),
        v("motor", { address: "%I0.0" }),
        v("MOTOR", { address: "%I0.0" }),
        v("NIVEL", { type: "INT", address: "%I0.2" }),
        v("SAIDA", { address: "%Q5.0" }),
        v("W", { type: "INT", address: "%MW0" }),
        v("BIT", { address: "%M1.0" }),
        v("INI", { initialValue: "talvez" }),
      ],
    );
    const codes = validateVariables(p).map(
      (i) => `${i.code}:${i.target.kind === "variable" ? i.target.id : ""}`,
    );
    expect(codes).toContain("VAR_NAME_INVALID:id-1X");
    expect(codes).toContain("VAR_NAME_DUPLICATE:id-motor");
    expect(codes).toContain("ADDR_DUPLICATE:id-MOTOR");
    expect(codes).toContain("ADDR_TYPE_MISMATCH:id-NIVEL");
    expect(codes).toContain("ADDR_NO_HARDWARE:id-SAIDA");
    expect(codes).toContain("ADDR_MEMORY_OVERLAP:id-W");
    expect(codes).toContain("VAR_INIT_INVALID:id-INI");
  });

  it("identificador e valor inicial IEC", () => {
    expect(isIecIdentifier("Motor_1")).toBe(true);
    expect(isIecIdentifier("A__B")).toBe(false);
    expect(isIecIdentifier("IF")).toBe(false);
    expect(parseInitialValue("BOOL", "1")).toEqual({ ok: true, value: true });
    expect(parseInitialValue("INT", "40000").ok).toBe(false);
    expect(parseInitialValue("TIME", "t#500MS")).toEqual({ ok: true, value: "T#500ms" });
  });

  it("blocos: número livre por tipo e duplicados", () => {
    const p = createDefaultPlcProject();
    expect(nextBlockNumber(p.programBlocks, "OB")).toBe(2);
    expect(nextBlockNumber(p.programBlocks, "FC")).toBe(1);
    const dup = {
      ...p,
      programBlocks: [...p.programBlocks, { ...p.programBlocks[0], id: "x", name: "Outro" }],
    };
    expect(validateBlocks(dup).some((i) => i.code === "BLOCK_NUMBER_DUPLICATE")).toBe(true);
  });
});

describe("referência cruzada", () => {
  it("encontra leitura/escrita no ST e no Ladder, ignorando comentários", () => {
    const p = createDefaultPlcProject();
    p.programBlocks = [
      {
        id: "st",
        name: "Logica",
        type: "FC",
        number: 1,
        language: "st",
        comment: "",
        code: "(* MOTOR := 0 *)\nmotor := START AND NOT STOP; // MOTOR\nX := MOTOR_2;",
      },
      {
        id: "lad",
        name: "Main",
        type: "OB",
        number: 1,
        language: "ladder",
        comment: "",
        code: "",
        ladder: {
          rungs: [
            {
              id: "r1",
              label: "",
              cells: [
                [
                  { kind: "XIC", operand: "%I0.0" },
                  { kind: "OTE", operand: "MOTOR" },
                ],
              ],
            },
          ],
        },
      },
    ];
    const refs = variableUsages(p, v("MOTOR", { address: "%Q0.0" }));
    expect(refs).toEqual([
      { blockId: "st", block: "FC1 Logica", where: "linha 2", access: "escrita" },
      { blockId: "lad", block: "OB1 Main", where: "Rede 1", access: "escrita" },
    ]);
    const start = variableUsages(p, v("START", { address: "%I0.0" }));
    expect(start.map((r) => r.access)).toEqual(["leitura", "leitura"]);
  });
});

describe("CSV de variáveis", () => {
  it("ida e volta, com proteção contra fórmula e linhas inválidas apontadas", () => {
    const csv = variablesToCsv([
      v("START", { address: "%I0.0", usage: "input", comment: "=HYPERLINK(1)" }),
      v("SP", { type: "REAL", initialValue: 1.5, retentive: true }),
    ]);
    expect(csv).toContain("'=HYPERLINK(1)");
    const back = parseVariablesCsv(csv);
    expect(back.errors).toEqual([]);
    expect(back.rows[0]).toMatchObject({
      name: "START",
      address: "%I0.0",
      usage: "input",
      comment: "=HYPERLINK(1)",
    });
    expect(back.rows[1]).toMatchObject({ type: "REAL", initialValue: 1.5, retentive: true });

    const bad = parseVariablesCsv("nome,tipo\nA,BOOL\nB,FOO\nC,INT");
    expect(bad.rows.map((r) => r.name)).toEqual(["A", "C"]);
    expect(bad.errors[0]).toMatch(/^Linha 3/);
  });

  it("mescla por nome sem diferenciar maiúsculas", () => {
    let n = 0;
    const r = mergeImportedVariables(
      [v("START")],
      [
        { name: "start", address: "%I0.1", type: "BOOL", retentive: false, comment: "" },
        { name: "NOVA", address: "", type: "INT", retentive: false, comment: "" },
      ],
      () => `new-${++n}`,
    );
    expect(r.created).toBe(1);
    expect(r.updated).toBe(1);
    expect(r.variables[0]).toMatchObject({ id: "id-START", address: "%I0.1" });
  });
});

describe("PLCopen XML", () => {
  it("usa atributo address, OB como program e não quebra comentário XML", () => {
    const p = project(
      [{ ...mod("m", "di-8x24v", "di", 8), label: "DI -- teste" }],
      [v("A", { address: "%IX0.0" })],
    );
    const xml = buildPlcOpenXml(p);
    expect(xml).toContain('<variable name="A" address="%I0.0">');
    expect(xml).toContain('pouType="program"');
    const comment = /<!-- Hardware rack:([\s\S]*?)-->/.exec(xml)?.[1] ?? "";
    expect(comment).not.toContain("--");
  });
});

describe("store: desfazer/refazer e seleção", () => {
  beforeEach(() => {
    usePlcStore.setState({
      project: createDefaultPlcProject(),
      past: [],
      future: [],
      selection: null,
    });
  });

  it("desfaz e refaz edições do usuário e limpa seleção de item que sumiu", () => {
    const s = usePlcStore.getState();
    s.recordUndo();
    s.addModule("cpu-modular", "CPU modular", "cpu", 0);
    const id = usePlcStore.getState().project.rack.modules[0].id;
    usePlcStore.getState().select({ kind: "module", id });
    usePlcStore.getState().undo();
    expect(usePlcStore.getState().project.rack.modules).toHaveLength(0);
    expect(usePlcStore.getState().selection).toBeNull();
    usePlcStore.getState().redo();
    expect(usePlcStore.getState().project.rack.modules).toHaveLength(1);
  });

  it("carregar outro projeto zera o histórico", () => {
    const s = usePlcStore.getState();
    s.recordUndo();
    s.setCycleTime(20);
    usePlcStore.getState().setProject({ ...createDefaultPlcProject(), cycleTimeMs: 50 });
    expect(usePlcStore.getState().past).toHaveLength(0);
  });

  it("mover módulo renumera os slots", () => {
    const s = usePlcStore.getState();
    s.addModule("cpu-modular", "CPU", "cpu", 0);
    s.addModule("di-8x24v", "DI", "di", 8);
    const di = usePlcStore.getState().project.rack.modules[1].id;
    usePlcStore.getState().moveModule(di, -1);
    const mods = usePlcStore.getState().project.rack.modules;
    expect(mods.map((m) => [m.label, m.slot])).toEqual([
      ["DI", 1],
      ["CPU", 2],
    ]);
  });
});

describe("guardas de interface", () => {
  it("painel direito do CLP não mostra o aviso do SCADA e não há botão aninhado", () => {
    const rp = readFileSync("src/components/right-panel.tsx", "utf8");
    expect(rp).toMatch(/activeMode === "plc"\) return <PlcPropertyPanel/);
    const canvas = readFileSync("src/components/canvases/plc-canvas.tsx", "utf8");
    expect(canvas).not.toMatch(/S7-1|Siemens/);
  });
});
