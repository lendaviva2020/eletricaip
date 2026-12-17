// @vitest-environment jsdom
// P1-3: assistente "Novo prontuário / quadro" — folha, carimbo, rede e exemplo.
import { describe, expect, it } from "vitest";
import {
  EMPTY_BOARD_FORM,
  EXAMPLE_NOTE,
  boardSetupFromForm,
  buildNewBoardDiagram,
  isUtilitySccInvalid,
  parsePositiveNumber,
} from "@/lib/onboarding/new-board";
import { analyzeNetwork } from "@/lib/diagram/connection/network-calculation";
import { ratingKeysOf, unconfirmedKeysOf } from "@/lib/diagram/unconfirmed-params";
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

describe("quadro de exemplo", () => {
  const doc = buildNewBoardDiagram({
    projectName: "Exemplo",
    setup: { template: "example", network: { earthing: "TN-S" } },
    now: NOW,
  });
  const nodes = Object.values(doc.nodes);

  it("é rotulado e todo valor nominal fica não confirmado", () => {
    expect(doc.metadata.drawing!.pages[0].title).toMatch(/^Exemplo/);
    expect(nodes.length).toBeGreaterThanOrEqual(9);
    for (const n of nodes) {
      const params = n.params as Record<string, unknown>;
      expect(params.notes).toBe(EXAMPLE_NOTE);
      const rating = ratingKeysOf(params).filter((k) => k !== "notes");
      expect(unconfirmedKeysOf(params).sort()).toEqual(expect.arrayContaining(rating.sort()));
      expect(rating.length).toBeGreaterThan(0);
    }
  });

  it("tem tags únicas e ramal de motor completo", () => {
    const tags = nodes.map((n) => n.params.tag);
    expect(new Set(tags).size).toBe(tags.length);
    expect(tags).toEqual(expect.arrayContaining(["T1", "Q0", "W1", "Q1", "K1", "F1", "M1", "Q2"]));
  });

  it("toda carga é alimentada pelo trafo e o curto no barramento é calculado", () => {
    const byTag = new Map(nodes.map((n) => [n.params.tag, n.id]));
    const adj = new Map<string, string[]>();
    for (const e of Object.values(doc.edges)) {
      adj.set(e.source, [...(adj.get(e.source) ?? []), e.target]);
    }
    const seen = new Set<string>([byTag.get("T1")!]);
    const queue = [byTag.get("T1")!];
    while (queue.length)
      for (const next of adj.get(queue.shift()!) ?? [])
        if (!seen.has(next)) {
          seen.add(next);
          queue.push(next);
        }
    expect(seen.size).toBe(nodes.length);
    // O cabo do alimentador (trafo → geral) é do usuário: sem comprimento/seção o
    // curto fica PENDENTE e aponta para esse trecho, nunca com valor presumido.
    const w1 = analyzeNetwork(doc).nodes[byTag.get("W1")!];
    expect(w1?.Ik3max_kA).toBeUndefined();
    const feeder = Object.values(doc.edges).find(
      (e) => e.source === byTag.get("T1") && e.target === byTag.get("Q0"),
    );
    expect(w1?.blockedByEdgeId).toBe(feeder?.id);
  });
});

describe("formulário → servidor", () => {
  it('converte o formulário e descarta S"k inválido em vez de arredondar', () => {
    const setup = boardSetupFromForm({
      ...EMPTY_BOARD_FORM,
      template: "example",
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
  it("alterna o modelo e repassa os campos ao pai", async () => {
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
    fireEvent.click(screen.getByTestId("board-template-example"));
    fireEvent.change(screen.getByTestId("board-company"), { target: { value: "ACME" } });
    fireEvent.change(screen.getByTestId("board-earthing"), { target: { value: "IT" } });
    expect(last.template).toBe("example");
    expect(last.company).toBe("ACME");
    expect(last.earthing).toBe("IT");
    expect(screen.getByTestId("board-template-example").getAttribute("aria-pressed")).toBe("true");
  });
});
