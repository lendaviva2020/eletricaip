/**
 * Texto exibido sob o símbolo: a TAG (designação IEC 81346) vem primeiro.
 *
 * Antes o canvas mostrava só `label || kind`: um componente arrastado da
 * biblioteca recebe o código da paleta ("QF", "KM") como rótulo, e a tag
 * aplicada por "Numerar dispositivos" nunca aparecia no desenho.
 */
import type { DiagramNode } from "../schema";
import { isValidDeviceTag, normalizeTag } from "@/lib/documentation/device-designation";

/** Código curto de paleta (ex.: "QF", "KM", "VFD") — não descreve o equipamento. */
const PALETTE_CODE = /^[A-Z_]{1,12}$/;

/**
 * Remove do início do rótulo uma designação ANTIGA (ex.: "KM-01 32A" com tag K1
 * → "32A"). A numeração IEC 81346 troca a tag, mas o rótulo guardava a
 * designação anterior e o desenho mostrava "K1 KM-01 32A".
 */
export function stripStaleDesignation(label: string, tag: string): string {
  const trimmed = label.trim();
  if (!tag) return trimmed;
  const [first, ...rest] = trimmed.split(/\s+/);
  if (!first || !isValidDeviceTag(first)) return trimmed;
  if (normalizeTag(first) === normalizeTag(tag)) return trimmed;
  return rest.join(" ");
}

export function nodeDisplayLabel(n: Pick<DiagramNode, "label" | "params">): string {
  const tag = typeof n.params.tag === "string" ? n.params.tag.trim() : "";
  const label = stripStaleDesignation(n.label ?? "", tag);
  if (!tag) return label || n.params.kind;
  if (!label || label === tag || PALETTE_CODE.test(label)) return tag;
  if (label.startsWith(`${tag} `) || label.startsWith(`${tag}-`)) return label;
  return `${tag} ${label}`;
}

/** Quebra o rótulo em linhas curtas (ramais vizinhos ficam a ~100 px). */
export function wrapLabel(text: string, maxChars = 18, maxLines = 3): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let cur = "";
  for (const w of words) {
    const next = cur ? `${cur} ${w}` : w;
    if (next.length <= maxChars || !cur) cur = next;
    else {
      lines.push(cur);
      cur = w;
    }
  }
  if (cur) lines.push(cur);
  if (lines.length > maxLines) {
    const kept = lines.slice(0, maxLines);
    kept[maxLines - 1] = `${kept[maxLines - 1].slice(0, maxChars - 1)}…`;
    return kept;
  }
  return lines;
}

/** Linhas do rótulo no canvas: a tag sozinha na 1ª linha e a descrição quebrada abaixo. */
export function nodeLabelLines(n: Pick<DiagramNode, "label" | "params">): string[] {
  const [first, ...rest] = nodeDisplayLabel(n).split(/\s+/);
  return [first ?? "", ...wrapLabel(rest.join(" "))].filter((l) => l.length > 0);
}

/**
 * Nível de detalhe do rótulo pelo zoom. Uma linha longa de 11,5 px vira um
 * borrão sobreposto aos ramais vizinhos quando o diagrama inteiro cabe na tela
 * (o caso normal no celular).
 */
export type LabelDetail = "full" | "tag" | "hidden";

/** Abaixo disso só a tag; abaixo de `LABEL_HIDE_SCALE`, nada. */
export const LABEL_FULL_SCALE = 0.75;
export const LABEL_HIDE_SCALE = 0.3;

export function labelDetailForScale(scale: number): LabelDetail {
  if (!Number.isFinite(scale) || scale >= LABEL_FULL_SCALE) return "full";
  if (scale >= LABEL_HIDE_SCALE) return "tag";
  return "hidden";
}

/**
 * Fator de escala do texto (no mundo) para a tag continuar legível na tela
 * quando o zoom diminui: mantém ~8,6 px na tela, limitado a 2×.
 */
export function labelScaleForZoom(scale: number): number {
  if (!Number.isFinite(scale) || scale <= 0 || scale >= LABEL_FULL_SCALE) return 1;
  return Math.min(2, LABEL_FULL_SCALE / scale);
}

/**
 * Posição local do rótulo para ele ficar sempre ABAIXO do símbolo na tela,
 * na horizontal, mesmo com o equipamento girado (o rótulo é filho do
 * container girado; aplicamos a rotação inversa).
 */
export function uprightLabelOffset(rotationDeg: number, dy: number): { x: number; y: number } {
  const t = (-(rotationDeg || 0) * Math.PI) / 180;
  const x = -dy * Math.sin(t);
  const y = dy * Math.cos(t);
  return { x: Math.abs(x) < 1e-9 ? 0 : x, y: Math.abs(y) < 1e-9 ? 0 : y };
}
