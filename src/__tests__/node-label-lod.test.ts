import { describe, expect, it } from "vitest";
import {
  LABEL_FULL_SCALE,
  LABEL_HIDE_SCALE,
  labelDetailForScale,
  labelScaleForZoom,
  nodeLabelLines,
  uprightLabelOffset,
} from "@/lib/diagram/render/node-label";
import type { DiagramNode } from "@/lib/diagram/schema";

const node = (label: string, tag?: string): Pick<DiagramNode, "label" | "params"> =>
  ({ label, params: { kind: "breaker", ...(tag ? { tag } : {}) } }) as unknown as Pick<
    DiagramNode,
    "label" | "params"
  >;

describe("rótulos do unifilar por nível de zoom", () => {
  it("tag sozinha na 1ª linha e descrição quebrada em linhas curtas", () => {
    const lines = nodeLabelLines(node("Disjuntor do misturador da caixa de separação", "Q1"));
    expect(lines[0]).toBe("Q1");
    expect(lines.length).toBeLessThanOrEqual(4);
    for (const l of lines.slice(1)) expect(l.length).toBeLessThanOrEqual(18);
  });

  it("completo de perto, só a tag de longe e oculto muito de longe", () => {
    expect(labelDetailForScale(1)).toBe("full");
    expect(labelDetailForScale(LABEL_FULL_SCALE)).toBe("full");
    expect(labelDetailForScale(0.5)).toBe("tag");
    expect(labelDetailForScale(LABEL_HIDE_SCALE)).toBe("tag");
    expect(labelDetailForScale(0.2)).toBe("hidden");
    expect(labelDetailForScale(Number.NaN)).toBe("full");
  });

  it("a tag cresce no mundo para continuar legível na tela, com limite de 2×", () => {
    expect(labelScaleForZoom(1)).toBe(1);
    expect(labelScaleForZoom(0.5)).toBeCloseTo(1.5);
    expect(labelScaleForZoom(0.3)).toBe(2);
    expect(labelScaleForZoom(0)).toBe(1);
  });

  it("o rótulo fica abaixo do símbolo na tela mesmo com o equipamento girado", () => {
    for (const deg of [0, 90, 180, 270]) {
      const o = uprightLabelOffset(deg, 24);
      const t = (deg * Math.PI) / 180;
      // Aplica a rotação do container: o resultado na tela é sempre (0, 24).
      const sx = o.x * Math.cos(t) - o.y * Math.sin(t);
      const sy = o.x * Math.sin(t) + o.y * Math.cos(t);
      expect(sx).toBeCloseTo(0);
      expect(sy).toBeCloseTo(24);
    }
  });
});
