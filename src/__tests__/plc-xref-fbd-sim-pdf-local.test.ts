import { describe, expect, it } from "vitest";
import { createDefaultPlcProject } from "@/lib/plc/types";
import type { PlcProject, PlcVariable } from "@/lib/plc/types";
import { multipleWriters, variableUsages } from "@/lib/plc/cross-reference";
import { createEmptyCompactProgramModel } from "@/lib/compact-studio/domain/migrations";
import type { CompactNode, CompactProgramModel } from "@/lib/compact-studio/domain/types";
import { plcBlockPageId } from "@/lib/compact-studio/integration/plc-block-pages";
import {
  buildStudyPdf,
  pdfSafeText,
  studyReportSections,
  STUDY_PDF_DISCLAIMER,
} from "@/lib/simulation/electrical-study-pdf";
import { computeElectricalStudy, StudyInput } from "@/lib/simulation/electrical-study-compute";
import { runLocalScenario } from "@/lib/simulation/local-scenarios";
import { runScenario } from "@/lib/simulation/test-scenarios.functions";
import { ScenarioConfig, Expectations } from "@/lib/simulation/test-scenario-engine";
import { buildScenarioPreset } from "@/lib/simulation/scenario-motors";

const v = (name: string, address = ""): PlcVariable => ({
  id: `v-${name}`,
  name,
  address,
  type: "BOOL",
  comment: "",
  retentive: false,
});

function node(id: string, pageId: string, blockType: string, ioSymbolId?: string): CompactNode {
  return {
    id,
    pageId,
    blockType,
    instanceName: id.toUpperCase(),
    category: "io",
    libraryVersion: "1",
    params: {},
    inputs: [],
    outputs: [],
    ioSymbolId,
  };
}

function setup(): { plc: PlcProject; studio: CompactProgramModel } {
  const base = createDefaultPlcProject();
  const plc: PlcProject = {
    ...base,
    variables: [v("PARTIDA", "%IX0.0"), v("K1", "%QX0.0"), v("SEM_USO")],
    programBlocks: [
      ...base.programBlocks,
      { id: "fb1", name: "Motores", type: "FC", number: 1, language: "fbd", code: "", comment: "" },
    ],
  };
  const page = plcBlockPageId("fb1");
  const empty = createEmptyCompactProgramModel();
  const studio: CompactProgramModel = {
    ...empty,
    pages: [
      ...empty.pages,
      { id: page, name: "FC1 · Motores", order: 9, gridCols: 24, gridRows: 16 },
      { id: "pg-solta", name: "Página solta", order: 10, gridCols: 24, gridRows: 16 },
    ],
    ioSymbols: [
      {
        id: "s1",
        ioKind: "DI",
        address: "I1",
        symbolicName: "partida",
        signalType: "BOOL",
        comment: "",
        retentive: false,
        initialValue: false,
      },
      {
        id: "s2",
        ioKind: "DO",
        address: "Q1",
        symbolicName: "K1",
        signalType: "BOOL",
        comment: "",
        retentive: false,
        initialValue: false,
      },
    ],
    nodes: [
      node("n1", page, "INPUT_DI", "s1"),
      node("n2", page, "OUTPUT_QO", "s2"),
      node("n3", "pg-solta", "OUTPUT_QO", "s2"),
      node("n4", "pg-solta", "FLAG_M", "s2"),
    ],
    connections: [
      {
        id: "c1",
        pageId: page,
        fromNodeId: "n1",
        fromPortId: "q",
        toNodeId: "n2",
        toPortId: "i",
        signalType: "BOOL",
      },
    ],
  };
  return { plc, studio };
}

describe("CLP — referência cruzada inclui as páginas FBD do FB Electric Studio", () => {
  it("leitura e escrita pelo símbolo de E/S, com bloco dono da página", () => {
    const { plc, studio } = setup();
    const partida = variableUsages(plc, plc.variables[0], studio);
    expect(partida).toEqual([
      expect.objectContaining({
        blockId: "fb1",
        block: "FC1 Motores",
        access: "leitura",
        studioPageId: plcBlockPageId("fb1"),
      }),
    ]);
    const k1 = variableUsages(plc, plc.variables[1], studio);
    expect(k1.filter((r) => r.access === "escrita").map((r) => r.block)).toEqual([
      "FC1 Motores",
      "FB Studio · Página solta",
    ]);
    // FLAG_M sem ligação: referência de leitura.
    expect(k1.some((r) => r.where.includes("N4") && r.access === "leitura")).toBe(true);
    expect(variableUsages(plc, plc.variables[2], studio)).toEqual([]);
    expect(multipleWriters(plc, studio).map((m) => m.variable.name)).toEqual(["K1"]);
  });

  it("sem modelo do Studio o comportamento antigo é preservado", () => {
    const { plc } = setup();
    expect(variableUsages(plc, plc.variables[1])).toEqual([]);
    expect(variableUsages(plc, plc.variables[1], null)).toEqual([]);
  });
});

describe("Simulação — PDF do estudo elétrico", () => {
  const computed = computeElectricalStudy(
    StudyInput.parse({
      kind: "short_circuit",
      transformer: { power_kVA: 500, secondary_V: 380, impedance_pct: 5, vector: "Dyn11" },
      voltage_V: 380,
      earthing: "TN-S",
    }),
  );

  it("seções com entradas, resultados, pendências e premissas", () => {
    const sections = studyReportSections({
      title: "Curto — T1",
      computed,
      inputs: [["Potência do trafo (kVA)", "500"]],
      pending: ["X/R de placa (opcional, não informado)"],
      notes: ["uk lido do unifilar"],
    });
    expect(sections.map((s) => s.heading)).toEqual([
      "Dados de entrada",
      "Resultados",
      "Pendências",
      "Premissas e avisos",
    ]);
    expect(sections[1].rows.some(([k]) => k.startsWith("I″k trifásico"))).toBe(true);
    expect(sections[2].rows[0][0]).toContain("X/R de placa");
    expect(sections[3].rows[0][0]).toBe("uk lido do unifilar");
  });

  it("gera um PDF rotulado como indicativo", () => {
    const pdf = buildStudyPdf({
      title: "Curto-circuito (IEC 60909) — T1",
      computed,
      inputs: [["Potência do trafo (kVA)", "500"]],
      pending: [],
      notes: [],
      issuedAt: "2026-12-19T10:00:00.000Z",
    });
    const raw = pdf.output();
    expect(raw.startsWith("%PDF-")).toBe(true);
    expect(raw).toContain("INDICATIVO");
    expect(raw).toContain("Resultados");
    expect(raw).toContain("Pend");
    expect(STUDY_PDF_DISCLAIMER).toContain("NR-10");
  });

  it("texto seguro para a fonte padrão do PDF", () => {
    expect(pdfSafeText("I″k ≤ 10 kA — Z = 2 Ω √3 κ")).toBe('I"k <= 10 kA - Z = 2  ohm raiz3 kappa');
  });
});

describe("Simulação — cenários de teste locais (sem servidor)", () => {
  const motors = [
    { id: "M1", name: "M1", power_kW: 7.5 },
    { id: "M2", name: "M2", power_kW: 15 },
  ];

  it("sem motores no unifilar não executa (nada de planta padrão)", () => {
    const r = runLocalScenario("normal", []);
    expect(r.ok).toBe(false);
  });

  it("mesmo resultado do motor do servidor (mesmo código, determinístico)", () => {
    for (const type of [
      "normal",
      "fault_injection",
      "protection_test",
      "interlock_test",
    ] as const) {
      const local = runLocalScenario(type, motors);
      expect(local.ok).toBe(true);
      if (!local.ok) continue;
      const preset = buildScenarioPreset(type, motors);
      const server = runScenario(
        ScenarioConfig.parse(preset.config),
        Expectations.parse(preset.expected),
      );
      expect(local.run.metrics).toEqual(server.metrics);
      expect(local.run.passed).toBe(server.evaluation.passed);
    }
  });

  it("falha injetada aciona proteção", () => {
    const r = runLocalScenario("fault_injection", motors);
    expect(r.ok && r.run.metrics.trips.length > 0).toBe(true);
    expect(r.ok && r.run.passed).toBe(true);
  });
});
