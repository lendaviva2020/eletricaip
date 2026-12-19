// Ferramentas de edição do unifilar/multifilar (puras e testáveis):
// copiar/colar/duplicar, alinhar/distribuir e busca de equipamento por tag.
// Toda mutação sai como UM comando `Batch` reversível (Ctrl+Z desfaz tudo).
import type { Command } from "./commands";
import { newId } from "./model";
import type { DiagramDoc, DiagramEdge, DiagramNode, NodeParams, SheetKind } from "./schema";
import {
  IEC_81346_CLASS,
  isValidDeviceTag,
  normalizeTag,
} from "@/lib/documentation/device-designation";

// ---------------------------------------------------------------------------
// Copiar / colar
// ---------------------------------------------------------------------------

export interface DiagramClipboard {
  sheet: SheetKind;
  nodes: DiagramNode[];
  /** Só as ligações com as DUAS pontas entre os equipamentos copiados. */
  edges: DiagramEdge[];
}

/** Copia os equipamentos selecionados (e as ligações internas entre eles). */
export function copySelection(
  doc: DiagramDoc,
  nodeIds: readonly string[],
): DiagramClipboard | null {
  const ids = new Set(nodeIds.filter((id) => doc.nodes[id]));
  if (ids.size === 0) return null;
  const nodes = [...ids].map((id) => structuredClone(doc.nodes[id]));
  const edges = Object.values(doc.edges)
    .filter((e) => ids.has(e.source) && ids.has(e.target))
    .map((e) => structuredClone(e));
  return { sheet: nodes[0].sheet, nodes, edges };
}

export interface PasteResult {
  command: Command;
  nodeIds: string[];
}

/**
 * Gera o comando de colagem: ids novos, posição deslocada, tags IEC 81346 únicas
 * (próxima livre da mesma letra; equipamento sem tag continua sem tag) e rótulo
 * preservado — só troca quando o rótulo era a própria tag antiga.
 * O comprimento do cabo NÃO é copiado: é dado de obra de outro trecho físico
 * (ausente = pendência). Seção, método e agrupamento seguem e serão conferidos
 * pelo dimensionamento.
 */
export function buildPasteCommand(
  doc: DiagramDoc,
  clip: DiagramClipboard,
  opts: { offset: { x: number; y: number }; sheet?: SheetKind; page?: string },
): PasteResult | null {
  if (clip.nodes.length === 0) return null;
  const sheet = opts.sheet ?? clip.sheet;
  const taken = new Set<string>();
  for (const n of Object.values(doc.nodes)) {
    const tag = n.params.tag;
    if (isValidDeviceTag(tag)) taken.add(normalizeTag(tag as string));
  }
  const nextTag = (letter: string): string => {
    let i = 1;
    while (taken.has(normalizeTag(`${letter}${i}`))) i++;
    const tag = `${letter}${i}`;
    taken.add(normalizeTag(tag));
    return tag;
  };
  const idMap = new Map<string, string>();
  const commands: Command[] = [];
  for (const src of clip.nodes) {
    const id = newId("n");
    idMap.set(src.id, id);
    const oldTag = typeof src.params.tag === "string" ? src.params.tag : undefined;
    let params: NodeParams = structuredClone(src.params);
    let label = src.label;
    if (isValidDeviceTag(oldTag)) {
      const letter = letterOf(oldTag as string, src.params.kind);
      const tag = nextTag(letter);
      params = { ...params, tag } as NodeParams;
      if (label.trim() && normalizeTag(label) === normalizeTag(oldTag as string)) label = tag;
    }
    const node: DiagramNode = {
      ...structuredClone(src),
      id,
      sheet,
      position: { x: src.position.x + opts.offset.x, y: src.position.y + opts.offset.y },
      label,
      params,
    };
    if (opts.page) node.page = opts.page;
    else delete node.page;
    commands.push({ type: "AddNode", node });
  }
  for (const e of clip.edges) {
    const source = idMap.get(e.source);
    const target = idMap.get(e.target);
    if (!source || !target) continue;
    const edge: DiagramEdge = { ...structuredClone(e), id: newId("e"), sheet, source, target };
    delete edge.waypoints;
    if (edge.cable) {
      const { length_m: _drop, ...rest } = edge.cable;
      edge.cable = rest;
    }
    commands.push({ type: "AddEdge", edge });
  }
  return { command: { type: "Batch", commands }, nodeIds: [...idMap.values()] };
}

/** Letra da tag original (K1 → K), ou a classe IEC 81346 do tipo. */
function letterOf(tag: string, kind: string): string {
  const m = /^[-=+]*([A-Za-z]+)/.exec(tag.trim());
  if (m) return m[1].toUpperCase();
  return IEC_81346_CLASS[kind] ?? "A";
}

// ---------------------------------------------------------------------------
// Alinhar / distribuir
// ---------------------------------------------------------------------------

export type AlignMode =
  "left" | "centerX" | "right" | "top" | "middleY" | "bottom" | "distributeX" | "distributeY";

/**
 * Alinha pelos CENTROS dos símbolos (posição do nó) — o símbolo IEC é desenhado
 * em torno da posição. Distribuir exige 3+ equipamentos e mantém os extremos.
 * Retorna null quando nada muda.
 */
export function buildAlignCommand(
  doc: DiagramDoc,
  nodeIds: readonly string[],
  mode: AlignMode,
): Command | null {
  const nodes = nodeIds.map((id) => doc.nodes[id]).filter((n): n is DiagramNode => Boolean(n));
  if (nodes.length < 2) return null;
  const xs = nodes.map((n) => n.position.x);
  const ys = nodes.map((n) => n.position.y);
  const target = new Map<string, { x: number; y: number }>();
  const set = (n: DiagramNode, x: number, y: number) => target.set(n.id, { x, y });
  switch (mode) {
    case "left": {
      const v = Math.min(...xs);
      nodes.forEach((n) => set(n, v, n.position.y));
      break;
    }
    case "right": {
      const v = Math.max(...xs);
      nodes.forEach((n) => set(n, v, n.position.y));
      break;
    }
    case "centerX": {
      const v = (Math.min(...xs) + Math.max(...xs)) / 2;
      nodes.forEach((n) => set(n, v, n.position.y));
      break;
    }
    case "top": {
      const v = Math.min(...ys);
      nodes.forEach((n) => set(n, n.position.x, v));
      break;
    }
    case "bottom": {
      const v = Math.max(...ys);
      nodes.forEach((n) => set(n, n.position.x, v));
      break;
    }
    case "middleY": {
      const v = (Math.min(...ys) + Math.max(...ys)) / 2;
      nodes.forEach((n) => set(n, n.position.x, v));
      break;
    }
    case "distributeX":
    case "distributeY": {
      if (nodes.length < 3) return null;
      const axis = mode === "distributeX" ? "x" : "y";
      const sorted = [...nodes].sort((a, b) => a.position[axis] - b.position[axis]);
      const first = sorted[0].position[axis];
      const step = (sorted[sorted.length - 1].position[axis] - first) / (sorted.length - 1);
      sorted.forEach((n, i) => {
        const v = first + step * i;
        if (axis === "x") set(n, v, n.position.y);
        else set(n, n.position.x, v);
      });
      break;
    }
  }
  const commands: Command[] = [];
  for (const n of nodes) {
    const to = target.get(n.id);
    if (!to) continue;
    const rounded = { x: Math.round(to.x), y: Math.round(to.y) };
    if (rounded.x === n.position.x && rounded.y === n.position.y) continue;
    commands.push({ type: "MoveNode", nodeId: n.id, from: n.position, to: rounded });
  }
  return commands.length ? { type: "Batch", commands } : null;
}

// ---------------------------------------------------------------------------
// Busca por tag / rótulo / tipo
// ---------------------------------------------------------------------------

export interface NodeSearchHit {
  id: string;
  tag: string;
  label: string;
  kind: string;
  page?: string;
  /** 0 = tag exata, 1 = tag começa com, 2 = contém na tag/rótulo/tipo. */
  rank: number;
}

const fold = (s: string): string =>
  s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();

/** Busca equipamentos da folha (unifilar/multifilar) por tag, rótulo ou tipo, sem acento. */
export function searchDiagramNodes(
  doc: DiagramDoc,
  sheet: SheetKind,
  query: string,
  limit = 20,
): NodeSearchHit[] {
  const q = fold(query.replace(/^[-=+]+/, ""));
  if (!q) return [];
  const hits: NodeSearchHit[] = [];
  for (const n of Object.values(doc.nodes)) {
    if (n.sheet !== sheet) continue;
    const tag = typeof n.params.tag === "string" ? n.params.tag : "";
    const ft = fold(tag.replace(/^[-=+]+/, ""));
    const fl = fold(n.label);
    const fk = fold(n.params.kind);
    let rank = -1;
    if (ft && ft === q) rank = 0;
    else if (ft && ft.startsWith(q)) rank = 1;
    else if (ft.includes(q) || fl.includes(q) || fk.includes(q)) rank = 2;
    if (rank < 0) continue;
    hits.push({ id: n.id, tag, label: n.label, kind: n.params.kind, page: n.page, rank });
  }
  hits.sort(
    (a, b) =>
      a.rank - b.rank ||
      a.tag.localeCompare(b.tag, "pt-BR", { numeric: true }) ||
      a.label.localeCompare(b.label, "pt-BR"),
  );
  return hits.slice(0, limit);
}
