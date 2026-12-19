import { describe, expect, it } from "vitest";
import { CanonicalProjectService } from "../canonical/project-service";
import { createPou, createTag, updatePouSource } from "../pou-editing";
import {
  declaredVariables,
  diagnosePou,
  monitoredValues,
  stCompletions,
} from "../st-editor-support";
import type { IndustrialProject } from "../canonical/types";

function projectWithPou(source: string): { project: IndustrialProject; pouId: string } {
  let project = CanonicalProjectService.createEmptyProject("Teste");
  const tag = createTag(project, { name: "Botao_Liga", dataType: "BOOL" });
  if (!tag.ok) throw new Error(tag.error);
  project = tag.project;
  const r = createPou(project, { name: "Principal", pouType: "PROGRAM", language: "ST" });
  if (!r.ok) throw new Error(r.error);
  return { project: updatePouSource(r.project, r.id, source), pouId: r.id };
}

const SRC = `PROGRAM Principal
VAR
    T1 : TON;
    Motor : BOOL := FALSE;
    Contagem : INT := 3;
END_VAR
T1(IN := Botao_Liga, PT := T#2s);
Motor := T1.Q;
END_PROGRAM`;

describe("inteligência do editor ST", () => {
  it("diagnóstico por POU enxerga as tags globais (sem falso 'não declarada')", () => {
    const { project, pouId } = projectWithPou(SRC);
    expect(diagnosePou(project, pouId).filter((d) => d.severity === "ERROR")).toEqual([]);
  });

  it("diagnóstico aponta variável não declarada na linha certa", () => {
    const { project, pouId } = projectWithPou(SRC.replace("Motor := T1.Q;", "Lampada := T1.Q;"));
    const errs = diagnosePou(project, pouId).filter((d) => d.severity === "ERROR");
    expect(errs.length).toBeGreaterThan(0);
    expect(errs[0].line).toBe(8);
  });

  it("texto depois de END_PROGRAM é erro (não é ignorado)", () => {
    const { project, pouId } = projectWithPou(`${SRC}\nMotor := TRUE;`);
    const errs = diagnosePou(project, pouId).filter((d) => d.severity === "ERROR");
    expect(errs.some((d) => d.line === 10 && /depois do fim/.test(d.message))).toBe(true);
  });

  it("tabela de variáveis lê seção, tipo e valor inicial", () => {
    const vars = declaredVariables(SRC);
    expect(vars.map((v) => [v.name, v.dataType, v.initialValue])).toEqual([
      ["T1", "TON", null],
      ["Motor", "BOOL", "FALSE"],
      ["Contagem", "INT", "3"],
    ]);
    expect(vars[1].line).toBe(4);
  });

  it("tabela de variáveis tolera texto com erro enquanto se digita", () => {
    const vars = declaredVariables(
      "PROGRAM P\nVAR\n  A : BOOL;\n  B : REAL := 1.5;\nEND_VAR\nA := ;\n",
    );
    expect(vars.map((v) => v.name)).toEqual(["A", "B"]);
  });

  it("autocompletar traz tags, blocos padrão, funções com parâmetros e pinos após o ponto", () => {
    const { project } = projectWithPou(SRC);
    const items = stCompletions(project, SRC);
    const labels = items.map((i) => i.label);
    expect(labels).toEqual(
      expect.arrayContaining(["Botao_Liga", "TON", "CTU", "R_TRIG", "LIMIT", "IF"]),
    );
    const t1 = items.find((i) => i.label === "T1");
    expect(t1?.insertText).toContain("IN := ");
    expect(t1?.insertText).toContain("PT := ");
    const pins = stCompletions(project, SRC, "T1").map((i) => i.label);
    expect(pins).toEqual(["IN", "PT", "Q", "ET"]);
    expect(stCompletions(project, SRC, "Motor")).toEqual([]);
  });

  it("monitoramento lista locais e tags com o valor atual", () => {
    const out = monitoredValues({ Motor: true, _loop_1: 0, X: 1.5 }, { botao_liga: false }, [
      "Botao_Liga",
    ]);
    expect(out).toEqual([
      { name: "Motor", value: true },
      { name: "X", value: 1.5 },
      { name: "Botao_Liga", value: false },
    ]);
    expect(monitoredValues(undefined, undefined, ["A"])).toEqual([]);
  });
});
