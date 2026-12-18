// @vitest-environment jsdom
// P1-3: assistente "Novo prontuário / quadro" — folha, carimbo e rede. Sem
// quadro de exemplo: o projeto sempre nasce vazio (o cliente monta do zero).
import { describe, expect, it } from "vitest";
import {
  EMPTY_BOARD_FORM,
  boardSetupFromForm,
  buildNewBoardDiagram,
  isUtilitySccInvalid,
  parsePositiveNumber,
} from "@/lib/onboarding/new-board";
import { initialProjectSnapshot, SnapshotSchema } from "@/lib/projects.functions";
import { diagramDocHasContent } from "@/lib/use-project-persistence";
import type { DiagramDoc } from "@/lib/diagram/schema";

const NOW = new Date(2026, 11, 17);

describe("quadro em branco", () => {
  it("cria folha A3 com carimbo só com o que foi informado", () => {
    const doc = buildNewBoardDiagram({
      projectName: "QGBT Frigorífico",
      client: "  Frigorífico XYZ ",
      setup: {
        titleBlock: { company: "Integra Engenharia", site: "  ", responsible: "" },
        network: { earthing: "TN-S" },
      },
      now: NOW,
    });
    expect(Object.keys(doc.nodes)).toHaveLength(0);
    expect(doc.metadata.title).toBe("QGBT Frigorífico");
    expect(doc.metadata.client).toBe("Frigorífico XYZ");
    const drawing = doc.metadata.drawing!;
    expect(drawing.format).toBe("A3");
    expect(drawing.showFrame).toBe(true);
    expect(drawing.pages).toEqual([
      { id: "p1", sheet: "unifilar", number: 1, title: "Diagrama unifilar" },
    ]);
    // Vazio fica ausente — nunca "a informar" nem espaço.
    expect(drawing.titleBlock).toEqual({
      company: "Integra Engenharia",
      client: "Frigorífico XYZ",
      date: "17/12/2026",
    });
    expect(doc.metadata.network).toEqual({ earthing: "TN-S" });
  });

  it("sem dado de rede não grava objeto de rede vazio", () => {
    const doc = buildNewBoardDiagram({ projectName: "P", setup: {}, now: NOW });
    expect(doc.metadata.network).toBeUndefined();
  });
});

describe("sem quadro pronto", () => {
  it("o projeto novo nunca traz equipamento, ligação ou exemplo", () => {
    const doc = buildNewBoardDiagram({
      projectName: "Q",
      // Cliente antigo que ainda mande "template: example" é ignorado (Zod remove).
      setup: { template: "example", network: { earthing: "TN-S" } } as never,
      now: NOW,
    });
    expect(Object.keys(doc.nodes)).toHaveLength(0);
    expect(Object.keys(doc.edges)).toHaveLength(0);
    expect(doc.metadata.drawing!.pages[0].title).toBe("Diagrama unifilar");
    expect(doc.metadata.network?.earthing).toBe("TN-S");
  });
});

describe("formulário → servidor", () => {
  it('converte o formulário e descarta S"k inválido em vez de arredondar', () => {
    const setup = boardSetupFromForm({
      ...EMPTY_BOARD_FORM,
      format: "A2",
      company: "ACME",
      earthing: "TT",
      utilityScc: "250,5",
      overhead: "yes",
      spda: "no",
    });
    expect(setup.network).toEqual({
      earthing: "TT",
      utilityScc_MVA: 250.5,
      overheadSupply: true,
      lightningProtection: false,
    });
    expect(boardSetupFromForm({ ...EMPTY_BOARD_FORM, utilityScc: "abc" }).network).toEqual({});
    expect(parsePositiveNumber("0")).toBeUndefined();
    expect(parsePositiveNumber("-3")).toBeUndefined();
    expect(isUtilitySccInvalid("")).toBe(false);
    expect(isUtilitySccInvalid("1e9")).toBe(true);
    expect(isUtilitySccInvalid("200000")).toBe(true);
  });

  it("snapshot inicial passa no esquema do servidor e carrega ao abrir", () => {
    const snap = initialProjectSnapshot(
      { name: "Q", board: boardSetupFromForm({ ...EMPTY_BOARD_FORM, company: "ACME" }) },
      NOW,
    );
    expect(SnapshotSchema.safeParse(snap).success).toBe(true);
    const diagram = snap.diagram as DiagramDoc;
    expect(diagram.metadata.drawing?.titleBlock.company).toBe("ACME");
    // Sem equipamentos, mas com folha/carimbo: o workspace carrega em vez de descartar.
    expect(diagramDocHasContent(diagram)).toBe(true);
  });

  it("projeto sem assistente continua nascendo vazio", () => {
    const snap = initialProjectSnapshot({ name: "Q" });
    expect(snap.diagram).toBeUndefined();
    expect(diagramDocHasContent({ nodes: {}, edges: {} })).toBe(false);
  });

  it("dado inválido é recusado antes de gravar", () => {
    expect(() =>
      initialProjectSnapshot({
        name: "Q",
        board: { network: { utilityScc_MVA: -1 } },
      }),
    ).toThrow();
  });
});

describe("campos do assistente", () => {
  it("repassa os campos ao pai e não oferece quadro de exemplo", async () => {
    const { render, screen, fireEvent } = await import("@testing-library/react");
    const { createElement, useState } = await import("react");
    const { NewBoardFields } = await import("@/components/onboarding/new-board-fields");
    let last = EMPTY_BOARD_FORM;
    function Host() {
      const [v, setV] = useState(EMPTY_BOARD_FORM);
      last = v;
      return createElement(NewBoardFields, { value: v, onChange: setV });
    }
    render(createElement(Host));
    expect(screen.queryByTestId("board-template-example")).toBeNull();
    fireEvent.change(screen.getByTestId("board-company"), { target: { value: "ACME" } });
    fireEvent.change(screen.getByTestId("board-earthing"), { target: { value: "IT" } });
    expect(last.company).toBe("ACME");
    expect(last.earthing).toBe("IT");
  });
});
