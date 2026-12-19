import { describe, expect, it, beforeEach } from "vitest";
import { CanonicalProjectService } from "../canonical/project-service";
import { IECCompilerPipeline } from "../iec/compiler/compiler-pipeline";
import { IECTaskScheduler } from "../iec/runtime/task-scheduler";
import { StParser } from "../iec/parser/st-parser";
import { parseIecTimeMs } from "../iec/runtime/standard-library";
import * as Edit from "../pou-editing";
import { normalizeStudioTab, useStudioStore } from "../studio-store";
import type { IndustrialProject } from "../canonical/types";

function projectWith(source: string, tags: Edit.NewTagInput[] = []): IndustrialProject {
  let p = CanonicalProjectService.createEmptyProject("Teste");
  for (const t of tags) {
    const r = Edit.createTag(p, t);
    if (!r.ok) throw new Error(r.error);
    p = r.project;
  }
  const r = Edit.createPou(p, { name: "Main", pouType: "PROGRAM", language: "ST" });
  if (!r.ok) throw new Error(r.error);
  return Edit.updatePouSource(r.project, r.id, source);
}

function run(project: IndustrialProject, cycles: number, cycleMs = 100) {
  const res = IECCompilerPipeline.compile(project);
  if (!res.compiledIR) throw new Error(JSON.stringify(res.compilationResult.diagnostics));
  const sched = new IECTaskScheduler(res.compiledIR);
  for (let i = 0; i < cycles; i++) sched.singleCycle(cycleMs);
  return sched;
}

describe("Studio IEC — criação do zero", () => {
  it("nova POU PROGRAM entra na tarefa principal e compila sem dados inventados", () => {
    const p = CanonicalProjectService.createEmptyProject("X");
    const r = Edit.createPou(p, { name: "Esteira", pouType: "PROGRAM", language: "ST" });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.project.taskConfigurations[0].pouIds).toContain(r.id);
    expect(r.project.pous[0].rawSourceST).toContain("PROGRAM Esteira");
    expect(r.project.pous[0].rawSourceST).not.toMatch(/Tank|Pump|50\.0/);
    expect(IECCompilerPipeline.compile(r.project).success).toBe(true);
  });

  it("valida nomes IEC e duplicados", () => {
    const p = CanonicalProjectService.createEmptyProject("X");
    expect(Edit.createPou(p, { name: "1abc", pouType: "PROGRAM", language: "ST" }).ok).toBe(false);
    expect(Edit.createPou(p, { name: "IF", pouType: "PROGRAM", language: "ST" }).ok).toBe(false);
    expect(
      Edit.createPou(p, { name: "Motor", pouType: "FUNCTION_BLOCK", language: "SFC" }).ok,
    ).toBe(false);
    const r = Edit.createTag(p, { name: "Motor", dataType: "BOOL" });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(
      Edit.createPou(r.project, { name: "motor", pouType: "PROGRAM", language: "ST" }).ok,
    ).toBe(false);
    expect(Edit.createTag(p, { name: "Nivel", dataType: "INT", initialValue: "2.5" }).ok).toBe(
      false,
    );
  });

  it("renomeia a POU e o cabeçalho do código; excluir remove da tarefa", () => {
    const p = projectWith("PROGRAM Main\nVAR\nEND_VAR\nEND_PROGRAM\n");
    const id = p.pous[0].id;
    const r = Edit.renamePou(p, id, "Linha1");
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.project.pous[0].rawSourceST.startsWith("PROGRAM Linha1")).toBe(true);
    const d = Edit.deletePou(r.project, id);
    expect(d.pous).toHaveLength(0);
    expect(d.taskConfigurations[0].pouIds).not.toContain(id);
  });

  it("abas antigas do explorador não deixam a tela vazia", () => {
    expect(normalizeStudioTab("HMI_EDITOR")).toBe("HMI_VIEW");
    expect(normalizeStudioTab("SAFETY_ANALYSIS")).toBe("SAFETY_ADVISOR");
    expect(normalizeStudioTab("MOTION_CONTROL")).toBe("MOTION_CONTROLLER");
    expect(normalizeStudioTab("POU_EDITOR")).toBe("ST_EDITOR");
  });
});

describe("Studio IEC — verificação de sintaxe ST", () => {
  it("aponta vários erros com linha e não descarta instrução inválida em silêncio", () => {
    const src = "PROGRAM Main\nVAR\n  a : INT;\nEND_VAR\na = 1;\na := 2\na := 3;\nEND_PROGRAM";
    const r = new StParser(src).parse();
    expect(r.diagnostics.length).toBeGreaterThanOrEqual(2);
    expect(r.diagnostics[0].line).toBe(5);
    expect(r.diagnostics.some((d) => d.line === 6 && d.message.includes("';'"))).toBe(true);
  });

  it("acusa END_PROGRAM ausente, tipo desconhecido, membro e pino inexistentes", () => {
    const p = projectWith(
      "PROGRAM Main\nVAR\n  t : TON;\n  x : MOTORX;\n  b : BOOL;\nEND_VAR\nt(IN := b, XX := T#1s);\nb := t.QQ;\n",
    );
    const res = IECCompilerPipeline.compile(p);
    const msgs = res.compilationResult.diagnostics.map((d) => d.message).join("\n");
    expect(res.success).toBe(false);
    expect(msgs).toContain("END_PROGRAM");
    expect(msgs).toContain("Tipo desconhecido 'MOTORX'");
    expect(msgs).toContain("não tem entrada 'XX'");
    expect(msgs).toContain("não tem o membro 'QQ'");
  });

  it("converte literais TIME", () => {
    expect(parseIecTimeMs("T#1s500ms")).toBe(1500);
    expect(parseIecTimeMs("TIME#2m")).toBe(120000);
    expect(parseIecTimeMs("T#abc")).toBeNull();
  });
});

describe("Studio IEC — execução determinística", () => {
  it("ELSIF executa (antes era ignorado) e valores iniciais de VAR valem", () => {
    const p = projectWith(
      "PROGRAM Main\nVAR\n  n : INT := 50;\nEND_VAR\nIF n < 10 THEN\n  Saida := 1;\nELSIF n < 80 THEN\n  Saida := 2;\nELSE\n  Saida := 3;\nEND_IF;\nEND_PROGRAM",
      [{ name: "Saida", dataType: "INT" }],
    );
    expect(run(p, 1).globalVariables.Saida).toBe(2);
  });

  it("TON com PT do código, R_TRIG e CTU com parâmetros nomeados", () => {
    const p = projectWith(
      [
        "PROGRAM Main",
        "VAR",
        "  t1 : TON;",
        "  borda : R_TRIG;",
        "  cont : CTU;",
        "END_VAR",
        "t1(IN := Partida, PT := T#300ms);",
        "Motor := t1.Q;",
        "borda(CLK := Partida);",
        "cont(CU := borda.Q, RESET := FALSE, PV := 3, CV => Contagem);",
        "END_PROGRAM",
      ].join("\n"),
      [
        { name: "Partida", dataType: "BOOL", initialValue: "TRUE" },
        { name: "Motor", dataType: "BOOL" },
        { name: "Contagem", dataType: "INT" },
      ],
    );
    const s = run(p, 2, 100);
    expect(s.globalVariables.Motor).toBe(false);
    expect(s.globalVariables.Contagem).toBe(1);
    s.singleCycle(100);
    expect(s.globalVariables.Motor).toBe(true);
    expect(s.globalVariables.Contagem).toBe(1);
  });

  it("CASE, FOR e funções padrão", () => {
    const p = projectWith(
      [
        "PROGRAM Main",
        "VAR",
        "  i : INT;",
        "  soma : INT;",
        "END_VAR",
        "soma := 0;",
        "FOR i := 1 TO 4 DO",
        "  soma := soma + i;",
        "END_FOR;",
        "CASE soma OF",
        "  10: Modo := 7;",
        "ELSE",
        "  Modo := 0;",
        "END_CASE;",
        "Lim := LIMIT(0, -5, 100);",
        "END_PROGRAM",
      ].join("\n"),
      [
        { name: "Modo", dataType: "INT" },
        { name: "Lim", dataType: "INT" },
      ],
    );
    const s = run(p, 1);
    expect(s.globalVariables.Modo).toBe(7);
    expect(s.globalVariables.Lim).toBe(0);
  });

  it("laço infinito não trava a simulação", () => {
    const p = projectWith(
      "PROGRAM Main\nVAR\n  k : INT;\nEND_VAR\nWHILE TRUE DO\n  k := k + 1;\nEND_WHILE;\nEND_PROGRAM",
    );
    const s = run(p, 1);
    expect(s.localVariables.Main.k).toBe(10_000);
  });
});

describe("Studio IEC — SFC executável", () => {
  beforeEach(() => {
    useStudioStore.setState({
      project: CanonicalProjectService.createEmptyProject("SFC"),
      scheduler: null,
      sfcEngines: {},
      isSimulating: false,
    });
  });

  it("passos e transições criados pelo usuário evoluem e acionam as saídas", () => {
    const st = useStudioStore.getState();
    expect(st.createTag({ name: "Inicio", dataType: "BOOL" }).ok).toBe(true);
    expect(st.createTag({ name: "Bomba", dataType: "BOOL" }).ok).toBe(true);
    const pou = st.createPou({ name: "Sequencia", pouType: "PROGRAM", language: "SFC" });
    expect(pou.ok).toBe(true);
    if (!pou.ok) return;
    const s1 = useStudioStore.getState().addSfcStep(pou.id, "Espera");
    const s2 = useStudioStore.getState().addSfcStep(pou.id, "Enchendo");
    if (!s1.ok || !s2.ok) throw new Error("passos");
    expect(
      useStudioStore.getState().addSfcAction(pou.id, s2.id, { variable: "Bomba", qualifier: "N" })
        .ok,
    ).toBe(true);
    const tr = useStudioStore.getState().project.pous[0].networks[0].sfcTransitions[0];
    useStudioStore.getState().setTransitionCondition(pou.id, tr.id, "Inicio");
    useStudioStore.getState().compileProject();
    useStudioStore.getState().stepSimulation(50);
    const sched = useStudioStore.getState().scheduler;
    expect(sched).not.toBeNull();
    expect(sched?.globalVariables.Bomba).toBe(false);
    useStudioStore.getState().forceVariable("Inicio", true);
    useStudioStore.getState().stepSimulation(50);
    expect(useStudioStore.getState().sfcEngines[pou.id].isStepActive(s2.id)).toBe(true);
    useStudioStore.getState().stepSimulation(50);
    expect(useStudioStore.getState().scheduler?.globalVariables.Bomba).toBe(true);
  });
});
