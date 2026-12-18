// SCADA SUPERVISÓRIO — Industrial Supervisory Unit & Integration Tests
// Standards: ISA-101 (HMI), ISA-18.2 (Alarms), IEC 62443 (Security), IEC 61131-3 (Control)

import { describe, it, expect, beforeEach } from "vitest";
import { useScadaStore } from "@/lib/scada/scada-store";
import { loadEteTestPlant } from "./fixtures/ete-test-plant";

describe("SCADA SUPERVISÓRIO — Core Architecture & State Engine", () => {
  beforeEach(() => {
    // Planta de TESTE carregada como um projeto (o app não traz planta pronta).
    loadEteTestPlant();
  });

  it("1. Sem projeto, o supervisório começa VAZIO (nenhum KPI, tag ou alarme inventado)", () => {
    useScadaStore.getState().resetToInitialState();
    const state = useScadaStore.getState();

    expect(state.activeView).toBe("overview");
    expect(state.currentProjectId).toBeNull();
    expect(state.totalFlowM3h).toBe(0);
    expect(state.totalPowerKw).toBe(0);
    expect(state.powerFactor).toBe(0);
    expect(state.systemEfficiencyPct).toBe(0);
    expect(Object.keys(state.equipments)).toHaveLength(0);
    expect(Object.keys(state.tags)).toHaveLength(0);
    expect(state.alarms).toHaveLength(0);
    expect(state.gatewayStatus.opcua.status).toBe("DISCONNECTED");
    expect(state.isSimulationMode).toBe(true);
  });

  it("2. Authoritative E-STOP: Halts pumps, trips critical alarm and logs security event", () => {
    const state = useScadaStore.getState();

    // Trigger Emergency Stop
    state.triggerEstop();

    const afterEstop = useScadaStore.getState();
    expect(afterEstop.estopActive).toBe(true);
    expect(afterEstop.totalFlowM3h).toBe(0);
    expect(afterEstop.totalPowerKw).toBeLessThan(20); // standby power

    // Check critical alarm created
    const estopAlarm = afterEstop.alarms.find((a) => a.tag === "ETE.SAFETY.ESTOP");
    expect(estopAlarm).toBeDefined();
    expect(estopAlarm?.priority).toBe("CRITICAL");
    expect(estopAlarm?.category).toBe("SAFETY");

    // Check equipments tripped
    expect(afterEstop.equipments["P-01"].status).toBe("TRIPPED");
    expect(afterEstop.equipments["P-02"].status).toBe("TRIPPED");

    // Check audit trail
    const estopLog = afterEstop.auditLogs.find((l) => l.action === "ESTOP_TRIGGER");
    expect(estopLog).toBeDefined();
    expect(estopLog?.severity).toBe("CRITICAL");

    // Rearm Emergency Stop
    afterEstop.rearmEstop();
    const afterRearm = useScadaStore.getState();
    expect(afterRearm.estopActive).toBe(false);
    expect(afterRearm.equipments["P-01"].status).toBe("STANDBY");
    expect(afterRearm.auditLogs.find((l) => l.action === "ESTOP_REARM")).toBeDefined();
  });

  it("3. ISA-18.2 Alarm Management: Acknowledging and clearing alarms", () => {
    const state = useScadaStore.getState();
    expect(state.alarms.length).toBeGreaterThanOrEqual(2);

    const firstAlarm = state.alarms[0];
    state.acknowledgeAlarm(firstAlarm.id, "OPERADOR_TESTE");

    const updated = useScadaStore.getState();
    const acked = updated.alarms.find((a) => a.id === firstAlarm.id);
    expect(acked?.state).toBe("ACK");
    expect(acked?.acknowledgedBy).toBe("OPERADOR_TESTE");

    // Acknowledge All
    updated.acknowledgeAllAlarms("SUPERVISOR");
    const allAcked = useScadaStore.getState();
    expect(allAcked.alarms.every((a) => a.state === "ACK" || a.state === "CLEARED")).toBe(true);
    expect(allAcked.criticalAlarmsCount).toBe(0);
    expect(allAcked.warningAlarmsCount).toBe(0);
  });

  it("4. Equipment Commands: START, STOP, AUTO, MANUAL and operator audit", () => {
    const state = useScadaStore.getState();

    state.commandEquipment("P-01", "STOP", "OP_01");
    expect(useScadaStore.getState().equipments["P-01"].status).toBe("STOPPED");

    state.commandEquipment("P-01", "START", "OP_01");
    expect(useScadaStore.getState().equipments["P-01"].status).toBe("RUNNING");

    state.commandEquipment("P-01", "MANUAL", "OP_01");
    expect(useScadaStore.getState().equipments["P-01"].mode).toBe("MANUAL");

    const cmdLog = useScadaStore
      .getState()
      .auditLogs.find((l) => l.action === "CMD_START" && l.equipment === "P-01");
    expect(cmdLog).toBeDefined();
  });

  it("5. Tag Registry: Forcing tag values and quality status updates", () => {
    const state = useScadaStore.getState();

    const before = state.tags["ETE.TK101.LEVEL"].value;
    state.forceTagValue("ETE.TK101.LEVEL", 99.8, {
      operator: "ENG_AUT",
      reason: "Transmissor em calibração",
    });
    const forcedState = useScadaStore.getState();
    const tag = forcedState.tags["ETE.TK101.LEVEL"];

    expect(tag.forced).toBe(true);
    expect(tag.quality).toBe("FORCED");
    expect(tag.value).toBe(99.8);

    // Release force
    forcedState.unforceTag("ETE.TK101.LEVEL", "ENG_AUT");
    const releasedState = useScadaStore.getState();
    const releasedTag = releasedState.tags["ETE.TK101.LEVEL"];

    expect(releasedTag.forced).toBe(false);
    // Volta ao valor real com qualidade INCERTA até a próxima leitura (antes o
    // valor forçado ficava na tela marcado como GOOD).
    expect(releasedTag.quality).toBe("UNCERTAIN");
    expect(releasedTag.value).toBe(before);
  });

  it("6. View Navigation: Supports all 11 mandatory supervisory views", () => {
    const state = useScadaStore.getState();
    const views = [
      "overview",
      "synoptics",
      "alarms",
      "trends",
      "equipments",
      "tags",
      "communication",
      "events",
      "reports",
      "hmi",
      "settings",
    ] as const;

    for (const v of views) {
      state.setActiveView(v);
      expect(useScadaStore.getState().activeView).toBe(v);
    }
  });

  it("7. Sem driver configurado, nenhum gateway aparece como conectado", () => {
    const gateway = useScadaStore.getState().gatewayStatus;

    expect(gateway.opcua.status).toBe("DISCONNECTED");
    expect(gateway.modbus.status).toBe("DISCONNECTED");
    expect(gateway.mqtt.status).toBe("DISCONNECTED");
  });

  it("8. Industrial Density & Equipment Registry: contains all process & electrical assets", () => {
    const eqs = useScadaStore.getState().equipments;

    // Electrical infrastructure
    expect(eqs["TR-01"]).toBeDefined();
    expect(eqs["QM-01"]).toBeDefined();
    expect(eqs["CCM-01"]).toBeDefined();
    expect(eqs["PLC-01"]).toBeDefined();

    // Tanks
    expect(eqs["T-101"]).toBeDefined();
    expect(eqs["T-102"]).toBeDefined();
    expect(eqs["T-105"]).toBeDefined();

    // Pumps & Motors P-01 to P-08
    for (let i = 1; i <= 8; i++) {
      const id = `P-0${i}`;
      expect(eqs[id]).toBeDefined();
      expect(eqs[id].category).toBe("PUMP");
    }

    // Valves V-01 to V-08
    for (let i = 1; i <= 8; i++) {
      const id = `V-0${i}`;
      expect(eqs[id]).toBeDefined();
      expect(eqs[id].category).toBe("VALVE");
    }

    // Filters and Sensors
    expect(eqs["F-01"]).toBeDefined();
    expect(eqs["LT-01"]).toBeDefined();
    expect(eqs["LT-02"]).toBeDefined();
    expect(eqs["LT-05"]).toBeDefined();
    expect(eqs["PT-01"]).toBeDefined();
    expect(eqs["FT-01"]).toBeDefined();
    expect(eqs["AIT-01"]).toBeDefined();
  });
});
