// 52ª rodada: nenhum editor traz planta, programa ou quadro pronto, e
// resposta inesperada do servidor não derruba as telas de perfil e equipe.
import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseMyProfile, normalizeAvatarUrl } from "@/lib/profile";
import { parseTenantList } from "@/hooks/use-active-tenant";
import {
  buildScenarioPreset,
  scenarioMotorId,
  scenarioMotorsFromDiagram,
} from "@/lib/simulation/scenario-motors";
import { runScenario } from "@/lib/simulation/test-scenarios.functions";
import { useScadaStore } from "@/lib/scada/scada-store";
import { createEmptyDoc } from "@/lib/diagram/model";
import type { DiagramDoc, DiagramNode } from "@/lib/diagram/schema";

const ROOT = join(__dirname, "..", "..");
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");

function motor(id: string, x: number, params: Record<string, unknown>): DiagramNode {
  return {
    id,
    sheet: "unifilar",
    position: { x, y: 0 },
    rotation: 0,
    label: id,
    params: { kind: "motor", ...params },
  } as DiagramNode;
}

describe("sem planta pronta", () => {
  it("os arquivos das plantas de demonstração saíram do app", () => {
    for (const p of [
      "src/lib/scada/demo-ete-seed.ts",
      "src/lib/simulation/mcc-demo-plant.ts",
      "src/components/plant-sim-panel.tsx",
      "src/components/scada/synoptic/ete-synoptic-p-and-id.tsx",
    ]) {
      expect(existsSync(join(ROOT, p)), p).toBe(false);
    }
  });

  it("nenhum editor oferece botão de exemplo ou planta de demonstração", () => {
    expect(read("src/components/canvases/ladder/rung-grid.tsx")).not.toMatch(/Carregar exemplo/);
    expect(read("src/components/studio/engineering-studio.tsx")).not.toMatch(/Carregar exemplo/);
    expect(read("src/components/onboarding/new-board-fields.tsx")).not.toMatch(/example/);
    expect(read("src/components/canvases/sim-canvas.tsx")).not.toMatch(/R-401|TEMP_M01/);
    expect(read("src/lib/studio/studio-store.ts")).not.toMatch(/createSampleIndustrialProject/);
  });

  it("o servidor do SCADA não tem atalho sem autorização pelo ID da demonstração", () => {
    for (const p of [
      "src/lib/scada/scada.functions.ts",
      "src/lib/scada/scada-operations.functions.ts",
      "src/lib/scada/alarm-management.functions.ts",
    ]) {
      expect(read(p), p).not.toMatch(/DEMO_ETE|demo-ete-seed/);
    }
  });

  it("o supervisório sem projeto não tem equipamento, tag, alarme nem driver conectado", () => {
    useScadaStore.getState().resetToInitialState();
    const s = useScadaStore.getState();
    expect(Object.keys(s.equipments)).toHaveLength(0);
    expect(Object.keys(s.tags)).toHaveLength(0);
    expect(s.alarms).toHaveLength(0);
    expect(s.totalFlowM3h).toBe(0);
    expect([s.gatewayStatus.opcua.status, s.gatewayStatus.modbus.status]).toEqual([
      "DISCONNECTED",
      "DISCONNECTED",
    ]);
  });
});

describe("cenários de teste com os motores do projeto", () => {
  const base = createEmptyDoc({ id: "d1" });
  const doc: DiagramDoc = {
    ...base,
    nodes: {
      m2: motor("m2", 200, { tag: "M-2", power_kW: 11, voltage_V: 380 }),
      m1: motor("m1", 100, { tag: "M-1", power_kW: 7.5 }),
      m3: motor("m3", 300, { tag: "M3" }),
    },
  };

  it("usa tag e potência do unifilar; motor sem potência vira pendência", () => {
    const r = scenarioMotorsFromDiagram(doc);
    expect(r.motors.map((m) => [m.id, m.power_kW])).toEqual([
      ["M_1", 7.5],
      ["M_2", 11],
    ]);
    expect(r.missingPower).toEqual(["M3"]);
    expect(scenarioMotorId("Ação/Motor çã 123456789")).toMatch(/^[A-Za-z0-9_]{1,16}$/);
  });

  it("roteiro de falha injeta no motor do projeto e a proteção atua", () => {
    const { motors } = scenarioMotorsFromDiagram(doc);
    const preset = buildScenarioPreset("fault_injection", motors);
    expect(JSON.stringify(preset.config.steps)).toContain('"M_1":"overload"');
    const out = runScenario(
      preset.config as Parameters<typeof runScenario>[0],
      preset.expected as Parameters<typeof runScenario>[1],
    );
    expect(Object.keys(out.final.motors).sort()).toEqual(["M_1", "M_2"]);
  });

  it("sem motores do projeto o cenário não roda (nada de planta padrão)", () => {
    expect(() => runScenario({ duration_s: 5, dt_s: 0.1, steps: [] }, undefined)).toThrow(
      /sem motores do projeto/i,
    );
  });
});

describe("resposta inesperada do servidor não derruba a tela", () => {
  it("perfil inválido vira erro tratável", () => {
    expect(() => parseMyProfile({})).toThrow(/perfil/i);
    expect(() => parseMyProfile(undefined)).toThrow();
    expect(normalizeAvatarUrl(undefined)).toBeNull();
    const ok = parseMyProfile({
      email: "a@b.c",
      createdAt: null,
      fullName: "",
      jobTitle: "",
      locale: "pt-BR",
      avatarUrl: "",
      providerAvatarUrl: null,
      organization: null,
    });
    expect(ok.email).toBe("a@b.c");
  });

  it("lista de empresas inválida vira erro tratável", () => {
    expect(() => parseTenantList({ error: "x" })).toThrow(/empresas/i);
    expect(parseTenantList([])).toEqual([]);
  });
});

describe("varredura 2: sem dado inventado nos editores restantes", () => {
  const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");

  it("widgets e equipamentos do editor HMI nascem sem tag e sem valor nominal", async () => {
    const { KIND_CATALOG } = await import("@/lib/project-store");
    for (const entry of Object.values(KIND_CATALOG)) {
      const defaults = entry.defaults ?? {};
      expect(defaults).not.toHaveProperty("tag");
      for (const key of Object.keys(defaults)) expect(["min", "max"]).toContain(key);
    }
  });

  it("script padrão do HMI não traz tanque/motor fictícios", () => {
    const src = read("src/components/canvases/scada-canvas.tsx");
    expect(src).not.toMatch(/TANQUE_NIVEL|TEMP_M01|PUMP_ON/);
  });

  it("servidor não tem relatório operacional com números inventados", () => {
    const src = read("src/lib/scada/scada.functions.ts");
    expect(src).not.toMatch(/generateOperationalReportData|M-01_CORRENTE|1428\.5/);
  });

  it("Studio IEC não tem tela HMI nem eixo fixos", () => {
    expect(read("src/components/studio/hmi-editor.tsx")).not.toMatch(/TK-101|PMP-01|1750 RPM/);
    expect(read("src/components/studio/motion-panel.tsx")).not.toMatch(/Eixo_Transportador_01/);
  });

  it("importador não carrega circuito de exemplo", () => {
    expect(read("src/components/importer/universal-import-modal.tsx")).not.toMatch(
      /SAMPLE_CANVAS_BUNDLE|Carregar Exemplo/,
    );
  });

  it("CLP da biblioteca não nasce com modelo de fabricante", () => {
    expect(read("src/lib/palette/component-catalog.ts")).not.toMatch(/S7-1200/);
  });
});

describe("varredura 3: telas sem números inventados e botões que funcionam", () => {
  const read3 = (p: string) => readFileSync(join(process.cwd(), p), "utf8");

  it("faixa do editor HMI mostra contagens reais, sem vazão/vibração/50 Hz fixos", () => {
    const src = read3("src/components/canvases/konva-canvas.tsx");
    expect(src).not.toMatch(/ISA-101 compliant|Live Sync|50 ?Hz/);
  });

  it("faturamento não exibe cartão fictício nem paginação falsa", () => {
    const src = read3("src/routes/settings.billing.tsx");
    expect(src).not.toContain("4242");
    expect(src).toContain("downloadInvoicesCsv");
  });

  it("equipe não tem matriz de permissões editável que não salva", () => {
    expect(existsSync(join(process.cwd(), "src/components/premium/permission-matrix.tsx"))).toBe(
      false,
    );
    expect(read3("src/routes/settings.team.tsx")).toContain("RoleCapabilitiesTable");
  });

  it("barra da simulação sem seletor de velocidade decorativo", () => {
    const src = read3("src/components/editor/sidebars/editor-sim-sidebar.tsx");
    expect(src).not.toMatch(/100x|Modo Operacional/);
  });

  it("ladder não exibe tempo de varredura antes da primeira varredura", () => {
    const src = read3("src/components/canvases/ladder/rung-grid.tsx");
    expect(src).toContain("useState<number | null>(null)");
  });

  it("widget do SCADA entra por toque (sem arrastar)", () => {
    const src = read3("src/components/editor/sidebars/editor-scada-sidebar.tsx");
    expect(src).toContain("nextFreeWidgetPosition");
    expect(src).toContain("onClick");
  });
});

describe("CSV de faturas", () => {
  it("protege contra fórmula e converte centavos", async () => {
    const { buildInvoicesCsv } = await import("@/lib/reports/csv-cell");
    const csv = buildInvoicesCsv([
      {
        id: "=cmd",
        created_at: "2026-12-01T10:00:00Z",
        amount: 11900,
        currency: "brl",
        status: "paid",
      },
    ]);
    const line = csv.split("\r\n")[1];
    expect(line).toBe(`"'=cmd";"2026-12-01";"BRL";"119.00";"paid"`);
  });
});

describe("filtro de período das tendências", () => {
  it("define as janelas de tempo", async () => {
    const { TIME_RANGE_MS } = await import("@/components/scada/views/scada-trends-view");
    expect(TIME_RANGE_MS["1m"]).toBe(60_000);
    // A sessão guarda até 1 h (3600 pontos): não há janela de 24 h sem dados.
    expect(TIME_RANGE_MS["1h"]).toBe(3_600_000);
    expect(Object.keys(TIME_RANGE_MS)).not.toContain("24h");
  });
});
