/**
 * SCADA Fase 4 — operação: paleta/vínculo guiado, frota ao vivo do diagrama,
 * configurações com efeito real, tendência, lista de alarmes com comentário e
 * alarmes de limite configurados pelo engenheiro.
 */
import { beforeEach, describe, expect, it } from "vitest";
import {
  expectedTypeLabel,
  isTagTypeCompatible,
  rankTagsForWidget,
  widgetExpectedTagType,
} from "@/lib/hmi/widget-binding";
import { deriveEquipmentFromTags, mergeEquipmentFleet } from "@/lib/scada/equipment-state";
import {
  canonicalEquipmentsFromDiagram,
  scadaEquipmentsFromDiagram,
} from "@/lib/scada/canonical-bridge";
import { createEmptyDoc, makeNode } from "@/lib/diagram/model";
import {
  alarmsToAnnounce,
  effectiveScanCycleMs,
  formatScanCycle,
  occurrenceKey,
  shouldSound,
  volumeToGain,
} from "@/lib/scada/supervisory-settings";
import {
  buildTrendRows,
  penLabel,
  penStatistics,
  rowAtCursor,
  sliceZoom,
  trendCsv,
} from "@/lib/scada/trend-analysis";
import { MAX_ACK_COMMENT, sanitizeOperatorComment, sortAlarms } from "@/lib/scada/alarm-list";
import {
  buildLimitAlarm,
  describeCondition,
  limitAlarmToDefinition,
  nextLimitAlarmId,
} from "@/lib/scada/limit-alarms";
import { HmiDocSchema, type LimitAlarm } from "@/lib/hmi/hmi-model";
import { useHmiStore } from "@/lib/hmi/hmi-store";
import { useScadaStore } from "@/lib/scada/scada-store";
import type {
  EquipmentTelemetry,
  ScadaAlarmItem,
  ScadaTagDefinition,
  ScadaTrendPoint,
} from "@/lib/scada/types";

function tag(name: string, value: ScadaTagDefinition["value"], quality = "GOOD") {
  return { name, value, quality } as unknown as ScadaTagDefinition;
}

function eq(partial: Partial<EquipmentTelemetry> = {}): EquipmentTelemetry {
  return {
    id: "M1",
    tag: "M1",
    status: "STOPPED",
    currentA: 0,
    ...partial,
  } as unknown as EquipmentTelemetry;
}

function alarm(partial: Partial<ScadaAlarmItem> = {}): ScadaAlarmItem {
  return {
    id: "a1",
    tag: "T1",
    description: "x",
    priority: "MEDIUM",
    state: "UNACK",
    timestamp: 1000,
    ...partial,
  } as unknown as ScadaAlarmItem;
}

describe("vínculo guiado de widget", () => {
  it("tipo esperado por widget e compatibilidade", () => {
    expect(widgetExpectedTagType("gauge")).toBe("NUMBER");
    expect(widgetExpectedTagType("motor")).toBe("BOOL");
    expect(widgetExpectedTagType("alarm_banner")).toBe("NONE");
    expect(widgetExpectedTagType("label")).toBe("ANY");
    expect(isTagTypeCompatible("BOOL", "bool")).toBe(true);
    expect(isTagTypeCompatible("BOOL", "REAL")).toBe(false);
    expect(isTagTypeCompatible("NUMBER", "INT")).toBe(true);
    expect(isTagTypeCompatible("NONE", "BOOL")).toBe(false);
    expect(expectedTypeLabel("NONE")).toBe("não usa tag");
  });

  it("ordena compatíveis primeiro sem descartar nenhuma", () => {
    const r = rankTagsForWidget(
      [
        { name: "Z_RUN", type: "BOOL" },
        { name: "A_CORR", type: "REAL" },
        { name: "B_RUN", type: "BOOL" },
      ],
      "BOOL",
    );
    expect(r.map((x) => x.name)).toEqual(["B_RUN", "Z_RUN", "A_CORR"]);
    expect(r[2].compatible).toBe(false);
  });
});

describe("frota ao vivo a partir do diagrama", () => {
  it("só nós do unifilar, id do equipamento estável e telemetria zerada", () => {
    const m = makeNode({
      id: "n1",
      sheet: "unifilar",
      label: "M1",
      params: { kind: "motor", tag: "M1", power_kW: 7.5 } as never,
      position: { x: 0, y: 0 },
    });
    const multi = makeNode({
      id: "n2",
      sheet: "multifilar",
      params: { kind: "motor", power_kW: 1 } as never,
      position: { x: 0, y: 0 },
    });
    const doc = createEmptyDoc({ nodes: { n1: m, n2: multi } });
    const list = canonicalEquipmentsFromDiagram(doc);
    expect(list).toHaveLength(1);
    expect(list[0].id).toBe("n1");
    const fleet = scadaEquipmentsFromDiagram(doc);
    expect(fleet.n1.status).not.toBe("RUNNING");
    expect(fleet.n1.currentA).toBe(0);
  });

  it("estado vem só de tags com qualidade boa", () => {
    const base = eq();
    expect(deriveEquipmentFromTags(base, {})).toBe(base);
    expect(deriveEquipmentFromTags(base, { M1_RUN: tag("M1_RUN", true, "BAD") })).toBe(base);
    const running = deriveEquipmentFromTags(base, {
      M1_RUN: tag("M1_RUN", true),
      M1_CURRENT_A: tag("M1_CURRENT_A", 12.3),
    });
    expect(running.status).toBe("RUNNING");
    expect(running.currentA).toBe(12.3);
    const tripped = deriveEquipmentFromTags(base, {
      M1_RUN: tag("M1_RUN", true),
      M1_FAULT: tag("M1_FAULT", true),
    });
    expect(tripped.status).toBe("TRIPPED");
  });

  it("junção preserva medições e remove o que saiu do diagrama", () => {
    const merged = mergeEquipmentFleet(
      { M1: eq({ displayName: "Novo" } as Partial<EquipmentTelemetry>) },
      {
        M1: eq({ status: "RUNNING", currentA: 9 }),
        M9: eq({ id: "M9", tag: "M9" }),
      },
    );
    expect(Object.keys(merged)).toEqual(["M1"]);
    expect(merged.M1.status).toBe("RUNNING");
    expect(merged.M1.currentA).toBe(9);
  });
});

describe("configurações com efeito real", () => {
  it("ciclo de atualização só aceita opções válidas", () => {
    expect(effectiveScanCycleMs(500)).toBe(500);
    expect(effectiveScanCycleMs(5)).toBe(1000);
    expect(effectiveScanCycleMs(undefined)).toBe(1000);
    expect(formatScanCycle(250)).toMatch(/250/);
  });

  it("sirene: só novas, críticas/altas, não reconhecidas e não restauradas", () => {
    const a = alarm({ id: "c", priority: "CRITICAL" });
    const list = [
      a,
      alarm({ id: "m", priority: "MEDIUM" }),
      alarm({ id: "h", priority: "HIGH", state: "ACK" }),
      alarm({ id: "r", priority: "HIGH", origin: "RESTORED" } as Partial<ScadaAlarmItem>),
    ];
    expect(alarmsToAnnounce(new Set(), list).map((x) => x.id)).toEqual(["c"]);
    expect(alarmsToAnnounce(new Set([occurrenceKey(a)]), list)).toHaveLength(0);
    expect(shouldSound(true, 50, true)).toBe(false);
    expect(shouldSound(true, 0, false)).toBe(false);
    expect(shouldSound(true, 50, false)).toBe(true);
    expect(volumeToGain(100)).toBeCloseTo(0.3);
    expect(volumeToGain(Number.NaN)).toBe(0);
  });
});

describe("tendência", () => {
  const points = [
    { timestamp: 1_000, A: 1, B: 10 },
    { timestamp: 2_000, A: 3 },
    { timestamp: 3_000, A: 5, B: 30 },
  ] as unknown as ScadaTrendPoint[];

  it("janela, zoom e cursor", () => {
    const rows = buildTrendRows(points, ["A", "B"], 1_500);
    expect(rows.map((r) => r.timestamp)).toEqual([2_000, 3_000]);
    const all = buildTrendRows(points, ["A", "B"], 60_000);
    expect(sliceZoom(all, 1, 99)).toHaveLength(2);
    expect(sliceZoom([], 0, 1)).toEqual([]);
    expect(rowAtCursor(all, 2_400)?.timestamp).toBe(2_000);
  });

  it("lacuna fica vazia no CSV e na estatística; fórmula é neutralizada", () => {
    const all = buildTrendRows(points, ["A", "B"], 60_000);
    expect(penStatistics(all, "B")).toMatchObject({ min: 10, max: 30, count: 2 });
    expect(penStatistics(all, "C")).toMatchObject({ min: null, avg: null, count: 0 });
    const csv = trendCsv(all, [{ key: "A" }, { key: "B", unit: "A" }, { key: "=CMD()" }]);
    const lines = csv.split("\n");
    expect(lines[0]).not.toMatch(/,=CMD/);
    expect(lines[2].endsWith(",3,,")).toBe(true);
    expect(penLabel("A")).toBe("A");
    expect(penLabel("A", "kW")).toBe("A (kW)");
  });
});

describe("lista de alarmes", () => {
  it("ordenações", () => {
    const list = [
      alarm({ id: "1", priority: "LOW", timestamp: 3, tag: "C" }),
      alarm({ id: "2", priority: "CRITICAL", timestamp: 1, tag: "A", state: "ACK" }),
      alarm({ id: "3", priority: "HIGH", timestamp: 2, tag: "B" }),
    ];
    expect(sortAlarms(list, "recent").map((a) => a.id)).toEqual(["1", "3", "2"]);
    expect(sortAlarms(list, "priority").map((a) => a.id)).toEqual(["2", "3", "1"]);
    expect(sortAlarms(list, "tag").map((a) => a.id)).toEqual(["2", "3", "1"]);
    expect(sortAlarms(list, "unackFirst").map((a) => a.id)).toEqual(["3", "1", "2"]);
    expect(list[0].id).toBe("1");
  });

  it("comentário saneado e limitado", () => {
    expect(sanitizeOperatorComment("  a\u0000\n  b ")).toBe("a b");
    expect(sanitizeOperatorComment("x".repeat(500))).toHaveLength(MAX_ACK_COMMENT);
  });

  it("reconhecer com comentário guarda o texto saneado", () => {
    const st = useScadaStore.getState();
    st.clearProjectContext();
    st.setProjectContext({
      projectId: "44444444-4444-4444-8444-444444444444",
      tenantId: "t",
      projectName: "Cliente",
      isDemo: false,
    });
    st.raiseExternalAlarm({
      key: "c1",
      tag: "T",
      description: "Alto",
      priority: "HIGH",
      source: "SIMULATION",
    });
    useScadaStore.getState().acknowledgeAlarm("ext:c1", "OP", " válvula\u0007 travada ");
    const a = useScadaStore.getState().alarms.find((x) => x.id === "ext:c1");
    expect(a?.state).toBe("ACK");
    expect(a?.ackComment).toBe("válvula travada");
  });
});

describe("alarmes de limite configurados", () => {
  beforeEach(() => {
    useHmiStore.getState().replaceDoc(HmiDocSchema.parse({ name: "T", nodes: [], edges: [] }));
  });

  it("valida entrada e gera ids livres", () => {
    expect(
      buildLimitAlarm({ tag: "T", kind: "HIGH", priority: "HIGH", description: "Alto" }, "ALM1").ok,
    ).toBe(false);
    const r = buildLimitAlarm(
      {
        tag: "T",
        kind: "HIGH",
        limit: 80,
        deadband: 2,
        delayS: 5,
        priority: "HIGH",
        description: "Corrente alta",
      },
      "ALM1",
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(describeCondition(r.alarm)).toBe("≥ 80");
    expect(nextLimitAlarmId([r.alarm])).toBe("ALM2");
    const def = limitAlarmToDefinition(r.alarm, "p");
    expect(def.id).toBe("cfg_ALM1");
    expect(def.analogLimits).toMatchObject({ high: 80, low: null, hysteresis: 2, delayOnMs: 5000 });
    const d = buildLimitAlarm(
      { tag: "B", kind: "DIGITAL", trigger: true, priority: "LOW", description: "Falha" },
      "ALM3",
    );
    expect(d.ok && limitAlarmToDefinition(d.alarm, "p").discreteTriggerValue).toBe(true);
  });

  it("store grava, remove e preserva os alarmes ao trocar o desenho", () => {
    const r = buildLimitAlarm(
      { tag: "T", kind: "LOW", limit: 10, priority: "MEDIUM", description: "Nível baixo" },
      "ALM1",
    );
    if (!r.ok) throw new Error(r.error);
    useHmiStore.getState().upsertAlarm(r.alarm);
    expect(useHmiStore.getState().doc.alarms).toHaveLength(1);
    const { alarms: _drop, ...docWithoutAlarms } = useHmiStore.getState().doc;
    void _drop;
    useHmiStore.getState().replaceDoc(docWithoutAlarms);
    expect(useHmiStore.getState().doc.alarms?.map((a: LimitAlarm) => a.id)).toEqual(["ALM1"]);
    expect(HmiDocSchema.safeParse(useHmiStore.getState().doc).success).toBe(true);
    useHmiStore.getState().removeAlarm("ALM1");
    expect(useHmiStore.getState().doc.alarms ?? []).toHaveLength(0);
  });
});
