// @vitest-environment jsdom
// 53ª rodada: tutorial guiado passo a passo em cada editor.
import { afterEach, describe, expect, it, beforeEach } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ptBR } from "@/lib/i18n/catalogs/pt-BR";
import { en } from "@/lib/i18n/catalogs/en";
import {
  EDITOR_TUTORIALS,
  clampStep,
  tutorialEditorFor,
  tutorialStepKeys,
  tutorialSteps,
} from "@/lib/tutorials/editor-tutorials";
import {
  hasSeenTutorial,
  markTourPending,
  openEditorTutorial,
  useTutorialStore,
} from "@/lib/tutorials/tutorial-store";
import { EditorTutorial, findVisibleTarget } from "@/components/editor-tutorial";
import { useEditorStore } from "@/lib/editor/store";

function lookup(catalog: unknown, key: string): unknown {
  return key.split(".").reduce<unknown>((node, part) => {
    if (node && typeof node === "object" && part in (node as Record<string, unknown>)) {
      return (node as Record<string, unknown>)[part];
    }
    return undefined;
  }, catalog);
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return name === "__tests__" ? [] : sourceFiles(full);
    return /\.tsx?$/.test(name) ? [full] : [];
  });
}

const ALL_SOURCE = sourceFiles(join(process.cwd(), "src/components"))
  .map((f) => readFileSync(f, "utf8"))
  .join("\n");

describe("conteúdo dos tutoriais", () => {
  const editors = Object.keys(EDITOR_TUTORIALS) as (keyof typeof EDITOR_TUTORIALS)[];

  it("cobre todos os editores do workspace", () => {
    expect(editors.sort()).toEqual(
      [
        "alarms",
        "compactStudio",
        "ladder",
        "multifilar",
        "plc",
        "scada",
        "sim",
        "studio",
        "unifilar",
      ].sort(),
    );
    expect(tutorialEditorFor("fbd")).toBe("compactStudio");
  });

  it("cada editor começa com boas-vindas, termina em conclusão e tem passos práticos", () => {
    for (const editor of editors) {
      const steps = EDITOR_TUTORIALS[editor];
      expect(steps[0]?.id).toBe("welcome");
      expect(steps[steps.length - 1]?.id).toBe("done");
      expect(steps.length).toBeGreaterThanOrEqual(4);
      expect(new Set(steps.map((s) => s.id)).size).toBe(steps.length);
    }
  });

  it("todo passo tem título e texto nos dois idiomas", () => {
    for (const editor of editors) {
      for (const step of EDITOR_TUTORIALS[editor]) {
        const keys = tutorialStepKeys(editor, step.id);
        for (const catalog of [ptBR, en]) {
          expect(String(lookup(catalog, keys.title) ?? ""), keys.title).not.toBe("");
          expect(String(lookup(catalog, keys.body) ?? ""), keys.body).not.toBe("");
        }
      }
    }
    for (const k of [
      "open",
      "ok",
      "back",
      "skip",
      "finish",
      "stepOf",
      "done",
      "tryIt",
      "notVisible",
    ]) {
      expect(lookup(ptBR, `tutorial.ui.${k}`)).toBeTruthy();
      expect(lookup(en, `tutorial.ui.${k}`)).toBeTruthy();
    }
  });

  it("todo alvo é um seletor válido que existe no código da interface", () => {
    for (const editor of editors) {
      for (const step of EDITOR_TUTORIALS[editor]) {
        for (const selector of step.targets ?? []) {
          expect(() => document.querySelector(selector)).not.toThrow();
          const m = /\[data-(tour|testid)="([^"]+)"\]/.exec(selector);
          expect(m, selector).not.toBeNull();
          const [, attr, name] = m as RegExpExecArray;
          const prefix = name.slice(0, name.lastIndexOf("-") + 1);
          const literal = ALL_SOURCE.includes(`data-${attr}="${name}"`);
          const templated = prefix !== "" && ALL_SOURCE.includes(`data-${attr}={\`${prefix}\${`);
          expect(literal || templated, `${editor}: ${selector}`).toBe(true);
        }
      }
    }
  });

  it("clampStep mantém o índice nos limites", () => {
    expect(clampStep(-3, 5)).toBe(0);
    expect(clampStep(9, 5)).toBe(4);
    expect(clampStep(Number.NaN, 5)).toBe(0);
    expect(clampStep(2, 0)).toBe(0);
  });
});

describe("estado do tutorial", () => {
  beforeEach(() => {
    localStorage.clear();
    useTutorialStore.setState({ editor: null, step: 0 });
  });

  it("OK avança, Voltar recua e o último OK conclui e marca como visto", () => {
    openEditorTutorial("ladder");
    const total = tutorialSteps("ladder").length;
    useTutorialStore.getState().back();
    expect(useTutorialStore.getState().step).toBe(0);
    for (let i = 1; i < total; i++) useTutorialStore.getState().next();
    expect(useTutorialStore.getState().step).toBe(total - 1);
    expect(hasSeenTutorial("ladder")).toBe(false);
    useTutorialStore.getState().next();
    expect(useTutorialStore.getState().editor).toBeNull();
    expect(hasSeenTutorial("ladder")).toBe(true);
  });

  it("sair também marca como visto", () => {
    openEditorTutorial("plc");
    useTutorialStore.getState().close();
    expect(hasSeenTutorial("plc")).toBe(true);
  });
});

describe("componente do tutorial", () => {
  afterEach(() => cleanup());
  beforeEach(() => {
    localStorage.clear();
    useTutorialStore.setState({ editor: null, step: 0 });
    useEditorStore.getState().setActiveMode("unifilar");
  });

  it("abre sozinho na 1ª visita, não bloqueia a tela e avança com OK", () => {
    render(<EditorTutorial />);
    const root = screen.getByTestId("editor-tutorial");
    expect(root.className).toContain("pointer-events-none");
    expect(screen.getByText(/Passo 1 de/)).toBeTruthy();
    act(() => {
      fireEvent.click(screen.getByTestId("editor-tutorial-ok"));
    });
    expect(screen.getByText(/Passo 2 de/)).toBeTruthy();
    act(() => {
      fireEvent.click(screen.getByText("Sair do tutorial", { selector: "button.h-9" }));
    });
    expect(screen.queryByTestId("editor-tutorial")).toBeNull();
    expect(hasSeenTutorial("unifilar")).toBe(true);
  });

  it("não reabre sozinho em editor já visto, mas reabre pelo botão", () => {
    localStorage.setItem("eletricai:tutorial-seen:v2:unifilar", "1");
    render(<EditorTutorial />);
    expect(screen.queryByTestId("editor-tutorial")).toBeNull();
    act(() => openEditorTutorial("unifilar"));
    expect(screen.getByTestId("editor-tutorial")).toBeTruthy();
  });

  it("após o onboarding abre o tutorial do unifilar mesmo já visto", () => {
    localStorage.setItem("eletricai:tutorial-seen:v2:unifilar", "1");
    markTourPending();
    render(<EditorTutorial />);
    expect(useTutorialStore.getState().editor).toBe("unifilar");
  });

  it("findVisibleTarget ignora elementos sem área e seletores inválidos", () => {
    document.body.innerHTML = '<div data-tour="x"></div>';
    expect(findVisibleTarget(['[data-tour="x"]', "::invalid::"])).toBeNull();
  });
});
