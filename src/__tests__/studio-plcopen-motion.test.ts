// @vitest-environment jsdom
import { describe, expect, it, beforeEach } from "vitest";
import { CanonicalProjectService } from "@/lib/studio/canonical/project-service";
import * as Edit from "@/lib/studio/pou-editing";
import type { IndustrialProject } from "@/lib/studio/canonical/types";
import {
  buildStudioPlcOpenXml,
  stBodyOf,
  studioPlcOpenFileName,
  tc6TypeXml,
} from "@/lib/studio/plcopen-export";
import {
  EMPTY_AXIS_FORM,
  addMotionAxis,
  axisToForm,
  deleteMotionAxis,
  updateMotionAxis,
  validateAxisForm,
  type AxisFormInput,
} from "@/lib/studio/motion/axis-editing";
import { MotionSimulator } from "@/lib/studio/motion/motion-simulator";
import { useStudioStore } from "@/lib/studio/studio-store";

function ok<T extends { ok: boolean }>(r: T): Extract<T, { ok: true }> {
  if (!r.ok) throw new Error(JSON.stringify(r));
  return r as Extract<T, { ok: true }>;
}

function sampleProject(): IndustrialProject {
  let p = CanonicalProjectService.createEmptyProject("Linha & <Teste>");
  p = ok(
    Edit.createTag(p, {
      name: "Nivel",
      dataType: "REAL",
      initialValue: "0",
      engineeringUnit: "%",
      description: 'Nível "tanque" <A&B>',
    }),
  ).project;
  const st = ok(Edit.createPou(p, { name: "Main", pouType: "PROGRAM", language: "ST" }));
  p = Edit.updatePouSource(
    st.project,
    st.id,
    "PROGRAM Main\nVAR\n  t1 : TON;\n  x : BOOL := TRUE;\nEND_VAR\n\nIF Nivel < 10.0 AND x THEN x := FALSE; END_IF;\n\nEND_PROGRAM\n",
  );
  const sfc = ok(Edit.createPou(p, { name: "Seq", pouType: "PROGRAM", language: "SFC" }));
  p = sfc.project;
  p = ok(Edit.addSfcStep(p, sfc.id, "Inicio")).project;
  p = ok(Edit.addSfcStep(p, sfc.id, "Encher")).project;
  const tr = p.pous.find((x) => x.id === sfc.id)!.networks[0].sfcTransitions[0];
  p = Edit.setTransitionCondition(p, sfc.id, tr.id, "Nivel < 80.0");
  const step = p.pous.find((x) => x.id === sfc.id)!.networks[0].sfcSteps[1];
  p = ok(Edit.addSfcAction(p, sfc.id, step.id, { variable: "Valvula", qualifier: "S" })).project;
  // Ação com código ST (formato do modelo canônico).
  return {
    ...p,
    pous: p.pous.map((x) =>
      x.id !== sfc.id
        ? x
        : {
            ...x,
            networks: x.networks.map((n) => ({
              ...n,
              sfcSteps: n.sfcSteps.map((s) =>
                s.id !== step.id
                  ? s
                  : {
                      ...s,
                      actions: [
                        ...s.actions,
                        {
                          id: crypto.randomUUID(),
                          actionName: "Abrir",
                          qualifier: "L" as const,
                          stCode: "x := TRUE;",
                          timeLimitMs: 2000,
                        },
                      ],
                    },
              ),
            })),
          },
    ),
  };
}

describe("Studio IEC — exportação PLCopen XML (TC6 v2.01)", () => {
  it("gera XML bem formado com POU ST, POU SFC, tarefa e tags globais, tudo escapado", () => {
    const xml = buildStudioPlcOpenXml(sampleProject(), { now: "2026-12-19T00:00:00.000Z" });
    const dom = new DOMParser().parseFromString(xml, "application/xml");
    expect(dom.getElementsByTagName("parsererror").length).toBe(0);
    expect(dom.documentElement.getAttribute("xmlns")).toBe("http://www.plcopen.org/xml/tc6_0201");
    expect(dom.querySelector("contentHeader")?.getAttribute("name")).toBe("Linha & <Teste>");

    const pous = [...dom.getElementsByTagName("pou")];
    expect(pous.map((p) => p.getAttribute("name"))).toEqual(["Main", "Seq"]);
    const main = pous[0];
    expect(main.getAttribute("pouType")).toBe("program");
    const locals = [...main.getElementsByTagName("localVars")[0].getElementsByTagName("variable")];
    expect(locals.map((v) => v.getAttribute("name"))).toEqual(["t1", "x"]);
    expect(locals[0].getElementsByTagName("derived")[0].getAttribute("name")).toBe("TON");
    const body = main.getElementsByTagName("ST")[0].textContent ?? "";
    expect(body).toContain("IF Nivel < 10.0 AND x THEN");
    expect(body).not.toContain("PROGRAM Main");
    expect(body).not.toContain("END_VAR");

    const sfc = pous[1];
    const steps = [...sfc.getElementsByTagName("step")];
    expect(steps.map((s) => s.getAttribute("name"))).toEqual(["Inicio", "Encher"]);
    expect(steps[0].getAttribute("initialStep")).toBe("true");
    const trans = sfc.getElementsByTagName("transition")[0];
    expect(trans.getElementsByTagName("ST")[0].textContent).toBe("Nivel < 80.0");
    const stepIds = steps.map((s) => s.getAttribute("localId"));
    expect(trans.getElementsByTagName("connection")[0].getAttribute("refLocalId")).toBe(stepIds[0]);
    expect(sfc.getElementsByTagName("actionBlock").length).toBe(1);
    const refs = [...sfc.querySelectorAll("actionBlock > action")];
    expect(refs.map((r) => r.getAttribute("qualifier"))).toEqual(["S", "L"]);
    expect(refs[0].querySelector("reference")?.getAttribute("name")).toBe("Valvula");
    expect(refs[1].getAttribute("duration")).toBe("T#2000ms");
    expect(sfc.querySelector("actions > action")?.getAttribute("name")).toBe("Encher_Abrir");
    expect(sfc.querySelector("actions > action ST")?.textContent).toBe("x := TRUE;");

    const task = dom.getElementsByTagName("task")[0];
    expect(task.getAttribute("interval")).toMatch(/^T#\d+ms$/);
    expect(
      [...task.getElementsByTagName("pouInstance")].map((i) => i.getAttribute("typeName")),
    ).toEqual(["Main", "Seq"]);

    const globals = [...dom.querySelectorAll("globalVars > variable")];
    expect(globals.map((g) => g.getAttribute("name"))).toEqual(["Nivel"]);
    expect(globals[0].textContent).toContain('Nível "tanque" <A&B> · Unidade: %');
  });

  it("projeto vazio também gera XML válido, sem POU inventada", () => {
    const xml = buildStudioPlcOpenXml(CanonicalProjectService.createEmptyProject("Vazio"));
    const dom = new DOMParser().parseFromString(xml, "application/xml");
    expect(dom.getElementsByTagName("parsererror").length).toBe(0);
    expect(dom.getElementsByTagName("pou").length).toBe(0);
    expect(dom.getElementsByTagName("globalVars").length).toBe(0);
  });

  it("tipos TC6, corpo ST e nome de arquivo", () => {
    expect(tc6TypeXml("int")).toBe("<INT/>");
    expect(tc6TypeXml("STRING")).toBe("<string/>");
    expect(tc6TypeXml("TIME_OF_DAY")).toBe("<TOD/>");
    expect(tc6TypeXml("Motor_UDT")).toBe('<derived name="Motor_UDT"/>');
    expect(stBodyOf("FUNCTION F : INT\nVAR_INPUT a : INT; END_VAR\nF := a;\nEND_FUNCTION")).toBe(
      "F := a;",
    );
    expect(studioPlcOpenFileName(CanonicalProjectService.createEmptyProject("Linha ção/1"))).toBe(
      "Linha_cao_1.xml",
    );
  });
});

const FORM: AxisFormInput = {
  name: "Eixo_X",
  unit: "mm",
  minPosition: "0",
  maxPosition: "500",
  maxVelocity: "200",
  maxAcceleration: "1000",
  maxDeceleration: "1200,5",
};

describe("Studio IEC — eixos de movimento", () => {
  it("formulário vazio não cria eixo: nada é presumido", () => {
    const p = CanonicalProjectService.createEmptyProject("M");
    const r = validateAxisForm(p, EMPTY_AXIS_FORM);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(Object.keys(r.errors).sort()).toEqual(
      [
        "maxAcceleration",
        "maxDeceleration",
        "maxPosition",
        "maxVelocity",
        "minPosition",
        "name",
        "unit",
      ].sort(),
    );
  });

  it("valida nome IEC, faixas e limites", () => {
    const p = CanonicalProjectService.createEmptyProject("M");
    const bad = validateAxisForm(p, { ...FORM, name: "1x", maxPosition: "-1", maxVelocity: "0" });
    expect(bad.ok).toBe(false);
    if (bad.ok) return;
    expect(bad.errors.name).toBeTruthy();
    expect(bad.errors.maxPosition).toContain("maior que o inferior");
    expect(bad.errors.maxVelocity).toContain("maior que zero");
  });

  it("adiciona, edita e exclui com os valores digitados", () => {
    let p = CanonicalProjectService.createEmptyProject("M");
    const a = ok(addMotionAxis(p, FORM));
    p = a.project;
    const axis = p.motionAxes[0];
    expect(axis).toMatchObject({
      name: "Eixo_X",
      unit: "mm",
      minPosition: 0,
      maxPosition: 500,
      maxVelocity: 200,
      maxAcceleration: 1000,
      maxDeceleration: 1200.5,
      state: "DISABLED",
    });
    expect(axisToForm(axis).maxDeceleration).toBe("1200.5");
    expect(addMotionAxis(p, FORM).ok).toBe(false); // nome duplicado
    const u = ok(updateMotionAxis(p, a.id, { ...FORM, maxVelocity: "150", unit: "graus" }));
    expect(u.project.motionAxes[0]).toMatchObject({ maxVelocity: 150, unit: "graus" });
    p = {
      ...u.project,
      motionGroups: [
        {
          id: crypto.randomUUID(),
          projectId: p.id,
          name: "G",
          groupType: "GANTRY",
          axisIds: [a.id],
          gcodeProgram: "",
        },
      ],
    };
    const d = deleteMotionAxis(p, a.id);
    expect(d.motionAxes).toHaveLength(0);
    expect(d.motionGroups[0].axisIds).toEqual([]);
  });

  it("simulador respeita os limites de software", () => {
    const p = ok(addMotionAxis(CanonicalProjectService.createEmptyProject("M"), FORM)).project;
    const sim = new MotionSimulator({ ...p.motionAxes[0] });
    sim.mcPower(true);
    expect(sim.mcMoveAbsolute(600, 100)).toBe(false);
    expect(sim.mcMoveAbsolute(100, 100)).toBe(true);
    sim.mcMoveVelocity(200);
    for (let i = 0; i < 100; i++) sim.update(0.1);
    expect(sim.axis.currentPosition).toBe(500);
    expect(sim.axis.state).toBe("ERROR_STOP");
  });

  describe("store", () => {
    beforeEach(() => {
      useStudioStore.setState({
        project: CanonicalProjectService.createEmptyProject("S"),
        selectedAxisId: null,
        motionSimulator: null,
        isDirty: false,
      });
    });
    it("adicionar seleciona o eixo, cria o simulador sobre cópia e marca o projeto como alterado", () => {
      const r = useStudioStore.getState().addMotionAxis(FORM);
      expect(r.ok).toBe(true);
      const s = useStudioStore.getState();
      expect(s.isDirty).toBe(true);
      expect(s.selectedAxisId).toBe(s.project.motionAxes[0].id);
      s.motionSimulator?.mcPower(true);
      expect(useStudioStore.getState().project.motionAxes[0].state).toBe("DISABLED");
      s.deleteMotionAxis(s.project.motionAxes[0].id);
      expect(useStudioStore.getState().motionSimulator).toBeNull();
      expect(useStudioStore.getState().getSnapshotSection).toBeTypeOf("function");
    });
  });
});
