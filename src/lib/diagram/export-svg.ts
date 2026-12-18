// Adapter DiagramDoc → SVG Vetorial Industrial.
// Gera SVG padronizado em conformidade com IEC 60617 para visualização e documentação.
import type { DiagramDoc, DiagramNode, SheetKind } from "@/lib/diagram/schema";
import { resolveVisualPort, rotatePort, type PortSide } from "@/lib/diagram/render/ports";
import {
  computeEdgeAnnotations,
  computeNodeBoundingBox,
  routeOrthogonalEdge,
} from "@/lib/diagram/render/wire-router";
import { SYMBOL_SIZE } from "@/lib/diagram/render/symbols";
import { symbolSvgPaths } from "@/lib/diagram/render/symbol-svg";
import { nodeDisplayLabel } from "@/lib/diagram/render/node-label";
import { unconfirmedKeysOf } from "@/lib/diagram/unconfirmed-params";
import {
  DEFAULT_PAGE_ID,
  TITLE_BLOCK_COLS,
  TITLE_BLOCK_ROWS,
  docForPage,
  drawingSetupOf,
  frameForPage,
  groupPageReferences,
  pageReferences,
  titleBlockCells,
  zoneMarks,
  type DrawingFrame,
} from "@/lib/diagram/pages";
import type { NetworkReport } from "@/lib/diagram/connection/network-calculation";

const HALF = SYMBOL_SIZE / 2;

/** Texto vindo do projeto (tags, título) nunca entra cru no SVG. */
export function escapeSvgText(raw: unknown): string {
  return String(raw ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Tensão/corrente do barramento no desenho: só valores do projeto. Valor ainda
 * "não confirmado" (padrão da biblioteca/IA) não vai para a prancha.
 */
function busbarRating(node: DiagramNode, label: string): string {
  if (node.params.kind !== "busbar") return "";
  const pending = new Set(unconfirmedKeysOf(node.params));
  const has = (txt: string) => label.replace(/\s+/g, "").includes(txt.replace(/\s+/g, ""));
  const parts: string[] = [];
  const v = node.params.voltage_V;
  const a = node.params.current_A;
  if (!pending.has("voltage_V") && v && !has(`${v} V`)) parts.push(`${v} V`);
  if (!pending.has("current_A") && a && !has(`${a} A`)) parts.push(`${a} A`);
  return parts.length > 0 ? ` · ${parts.join(" / ")}` : "";
}

/** Quebra o rótulo em linhas curtas (prancha impressa: ramais vizinhos a ~100 px). */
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

/** Rótulo do equipamento: tag em destaque e descrição em linhas curtas (barramento: acima da barra). */
function labelSvg(node: DiagramNode): string {
  const full = nodeDisplayLabel(node);
  const text = full + busbarRating(node, full);
  if (node.params.kind === "busbar") {
    return `<text x="0" y="-12" fill="#e2e8f0" stroke="#0b0f17" stroke-width="3" stroke-linejoin="round" paint-order="stroke" font-family="sans-serif" font-size="11.5" font-weight="600" text-anchor="middle">${escapeSvgText(text)}</text>`;
  }
  const [first, ...rest] = text.split(/\s+/);
  const lines = [first ?? "", ...wrapLabel(rest.join(" "))].filter((l) => l.length > 0);
  return `<text x="0" y="36" fill="#e2e8f0" stroke="#0b0f17" stroke-width="3" stroke-linejoin="round" paint-order="stroke" font-family="sans-serif" text-anchor="middle">${lines
    .map(
      (l, k) =>
        `<tspan x="0" dy="${k === 0 ? 0 : 11}" font-size="${k === 0 ? 11.5 : 9}" font-weight="${k === 0 ? 600 : 400}">${escapeSvgText(l)}</tspan>`,
    )
    .join("")}</text>`;
}

/** Porta como o canvas resolve (id visual, papel de origem/destino, rotação). */
function visualPortWorld(
  node: DiagramNode,
  portId: string | undefined,
  role: "source" | "target",
): { x: number; y: number; side: PortSide } {
  const port = resolveVisualPort(node.params.kind, portId, role, node.params);
  if (!port) return { ...node.position, side: role === "source" ? "bottom" : "top" };
  const r = rotatePort(port, node.rotation ?? 0);
  return { x: node.position.x + r.x, y: node.position.y + r.y, side: port.side };
}

/** Moldura, zonas e carimbo da folha em SVG (todo texto escapado). */
function frameSvg(frame: DrawingFrame, doc: DiagramDoc, sheet: SheetKind, pageId: string): string {
  const band = 20;
  const zx = frame.inner.x + band;
  const zy = frame.inner.y + band;
  const zw = frame.inner.width - 2 * band;
  const zh = frame.inner.height - 2 * band;
  let out = `
  <g id="frame" fill="none" stroke="#64748b">
    <rect x="${frame.x}" y="${frame.y}" width="${frame.width}" height="${frame.height}" stroke-width="1" stroke-opacity="0.5"/>
    <rect x="${frame.inner.x}" y="${frame.inner.y}" width="${frame.inner.width}" height="${frame.inner.height}" stroke-width="2.5"/>
    <rect x="${zx}" y="${zy}" width="${zw}" height="${zh}" stroke-width="1"/>`;
  for (let c = 1; c < frame.columns; c++) {
    const x = zx + (c * zw) / frame.columns;
    out += `<line x1="${x}" y1="${frame.inner.y}" x2="${x}" y2="${zy}"/><line x1="${x}" y1="${zy + zh}" x2="${x}" y2="${frame.inner.y + frame.inner.height}"/>`;
  }
  for (let r = 1; r < frame.rows; r++) {
    const y = zy + (r * zh) / frame.rows;
    out += `<line x1="${frame.inner.x}" y1="${y}" x2="${zx}" y2="${y}"/><line x1="${zx + zw}" y1="${y}" x2="${frame.inner.x + frame.inner.width}" y2="${y}"/>`;
  }
  out += `</g>
  <g id="zones" fill="#94a3b8" font-family="monospace" font-size="11" text-anchor="middle" dominant-baseline="middle">`;
  for (const m of zoneMarks(frame)) {
    out += `<text x="${m.x}" y="${m.y}">${escapeSvgText(m.label)}</text>`;
  }
  const tb = frame.titleBlock;
  const cw = tb.width / TITLE_BLOCK_COLS;
  const rh = tb.height / TITLE_BLOCK_ROWS;
  out += `</g>
  <g id="title-block">
    <rect x="${tb.x}" y="${tb.y}" width="${tb.width}" height="${tb.height}" fill="#0b1220" stroke="#64748b" stroke-width="2"/>`;
  for (const cell of titleBlockCells(doc, sheet, pageId)) {
    const x = tb.x + cell.col * cw;
    const y = tb.y + cell.row * rh;
    out += `
    <rect x="${x}" y="${y}" width="${cell.span * cw}" height="${rh}" fill="none" stroke="#64748b"/>
    <text x="${x + 6}" y="${y + 12}" fill="#94a3b8" font-family="sans-serif" font-size="8">${escapeSvgText(cell.label.toUpperCase())}</text>
    <text x="${x + 6}" y="${y + 30}" fill="#e2e8f0" stroke="#0b0f17" stroke-width="3" stroke-linejoin="round" paint-order="stroke" font-family="sans-serif" font-size="${cell.emphasis ? 13 : 11}"${cell.emphasis ? ' font-weight="bold"' : ""}>${escapeSvgText(cell.value)}</text>`;
  }
  out += `
  </g>`;
  return out;
}

/**
 * SVG de uma folha do diagrama. Com moldura ligada, a folha inteira (zonas e
 * carimbo NBR 10582); sem moldura, recorte justo do conteúdo.
 */
export interface DiagramSvgOptions {
  /**
   * Resultado do cálculo de rede (`analyzeNetwork`) do documento inteiro. Quando
   * informado, cada barramento/CCM do unifilar recebe a etiqueta de curto
   * (Ik3 máx. e Ik1 mín.); ponto indeterminado mostra "pendente", nunca um valor.
   */
  shortCircuit?: NetworkReport;
}

const SHORT_CIRCUIT_KINDS = new Set(["busbar", "ccm"]);
const fmtKa = (v: number) => v.toLocaleString("pt-BR", { maximumFractionDigits: 2 });

/** Linhas da etiqueta de curto de um ponto. PURO; exportado para teste. */
export function shortCircuitLabelLines(report: NetworkReport, nodeId: string): string[] | null {
  const r = report.nodes[nodeId];
  if (!r) return null;
  if (r.Ik3max_kA === undefined) return ["Ik pendente (dados de cabo/fonte)"];
  const lines = [`Ik3 máx. ${fmtKa(r.Ik3max_kA)} kA`];
  if (r.Ik1min_kA !== undefined) lines.push(`Ik1 mín. ${fmtKa(r.Ik1min_kA)} kA`);
  else
    lines.push(
      report.earthing === "TT" ? "Ik1 mín. n/a (TT: proteção por DR)" : "Ik1 mín. pendente",
    );
  return lines;
}

function shortCircuitSvg(nodes: DiagramNode[], report: NetworkReport): string {
  let out = "";
  for (const n of nodes) {
    if (n.sheet !== "unifilar" || !SHORT_CIRCUIT_KINDS.has(n.params.kind)) continue;
    const lines = shortCircuitLabelLines(report, n.id);
    if (!lines) continue;
    const box = computeNodeBoundingBox(n);
    // Abaixo e à direita do símbolo: o rótulo do barramento ocupa o lado de cima.
    const x = box.maxX + 8;
    const y = box.maxY + 12;
    out += `<text x="${x}" y="${y}">${lines
      .map((l, i) => `<tspan x="${x}" dy="${i === 0 ? 0 : 12}">${escapeSvgText(l)}</tspan>`)
      .join("")}</text>`;
  }
  return out
    ? `\n  <g id="short-circuit" font-family="monospace" font-size="10" font-weight="bold" fill="#38bdf8" paint-order="stroke" stroke="#0b0f17" stroke-width="3">${out}</g>`
    : "";
}

export function diagramToSvg(
  fullDoc: DiagramDoc,
  sheet: SheetKind,
  pageId: string = DEFAULT_PAGE_ID,
  options: DiagramSvgOptions = {},
): string {
  const doc = docForPage(fullDoc, sheet, pageId);
  const setup = drawingSetupOf(fullDoc);
  const frame = setup.showFrame ? frameForPage(fullDoc, sheet, pageId, setup.format) : null;
  const sheetNodes = Object.values(doc.nodes).filter((n) => n.sheet === sheet);
  const sheetEdges = Object.values(doc.edges).filter((e) => e.sheet === sheet);

  if (sheetNodes.length === 0) {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600" viewBox="0 0 800 600">
      <rect width="800" height="600" fill="#0b0f17"/>
      <text x="400" y="300" fill="#94a3b8" text-anchor="middle" font-family="monospace" font-size="16">
        Diagrama Vazio (${escapeSvgText(sheet)})
      </text>
    </svg>`;
  }

  // Calcular limites (bounding box)
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (const n of sheetNodes) {
    minX = Math.min(minX, n.position.x - HALF - 40);
    maxX = Math.max(maxX, n.position.x + HALF + 40);
    minY = Math.min(minY, n.position.y - HALF - 40);
    maxY = Math.max(maxY, n.position.y + HALF + 40);
  }

  const margin = 60;
  minX -= margin;
  minY -= margin;
  maxX += margin;
  maxY += margin + 80; // espaço para selo de engenharia

  if (frame) {
    minX = Math.min(minX, frame.x);
    minY = Math.min(minY, frame.y);
    maxX = Math.max(maxX, frame.x + frame.width);
    maxY = Math.max(maxY, frame.y + frame.height);
  }
  const width = Math.max(800, maxX - minX);
  const height = Math.max(600, maxY - minY);

  let svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="${minX} ${minY} ${width} ${height}">
  <defs>
    <pattern id="grid" width="20" height="20" patternUnits="userSpaceOnUse">
      <circle cx="1" cy="1" r="0.8" fill="#1e293b"/>
    </pattern>
  </defs>

  <!-- Fundo industrial escuro com grid -->
  <rect x="${minX}" y="${minY}" width="${width}" height="${height}" fill="#0b0f17"/>
  <rect x="${minX}" y="${minY}" width="${width}" height="${height}" fill="url(#grid)"/>

${frame ? frameSvg(frame, fullDoc, sheet, pageId) : ""}

  <!-- Ligações (Edges) -->
  <g id="edges">`;

  // Mesmo traçado do canvas: porta visual, roteador ortogonal com desvio de
  // equipamentos (até 250 nós/300 ligações) e pontos de derivação.
  const useObstacles = sheetNodes.length <= 250 && sheetEdges.length <= 300;
  const boxes = new Map(
    useObstacles ? sheetNodes.map((n) => [n.id, computeNodeBoundingBox(n)] as const) : [],
  );
  const plans: Array<{
    id: string;
    source: string;
    sourcePort?: string;
    target: string;
    targetPort?: string;
    isBusbarTap: boolean;
    busbarPoint?: { x: number; y: number };
    points: Array<{ x: number; y: number }>;
    signal: boolean;
  }> = [];
  for (const e of sheetEdges) {
    const src = doc.nodes[e.source];
    const tgt = doc.nodes[e.target];
    if (!src || !tgt) continue;
    const from = visualPortWorld(src, e.sourcePort, "source");
    const to = visualPortWorld(tgt, e.targetPort, "target");
    const obstacles = [...boxes.entries()]
      .filter(([id]) => id !== src.id && id !== tgt.id)
      .map(([, b]) => b);
    const points = routeOrthogonalEdge({
      from,
      to,
      srcSide: from.side,
      tgtSide: to.side,
      obstacles,
      existingWaypoints: e.waypoints,
    });
    const srcBus = src.params.kind === "busbar";
    const tgtBus = tgt.params.kind === "busbar";
    plans.push({
      id: e.id,
      source: e.source,
      sourcePort: e.sourcePort,
      target: e.target,
      targetPort: e.targetPort,
      isBusbarTap: srcBus || tgtBus,
      busbarPoint: srcBus ? from : tgtBus ? to : undefined,
      points,
      signal: e.kind === "signal",
    });
  }
  for (const pl of plans) {
    if (pl.points.length < 2) continue;
    const d = pl.points.map((pt, k) => `${k === 0 ? "M" : "L"}${pt.x} ${pt.y}`).join(" ");
    svg += pl.signal
      ? `<path d="${d}" stroke="#f97316" stroke-width="1.5" fill="none" stroke-dasharray="4,4"/>`
      : `<path d="${d}" stroke="#f8fafc" stroke-width="2" fill="none" stroke-linejoin="round"/>`;
  }
  for (const jn of computeEdgeAnnotations(plans).junctions) {
    svg += `<circle cx="${jn.x}" cy="${jn.y}" r="4" fill="#f8fafc"/>`;
  }

  svg += `
  </g>

  <!-- Componentes (Nodes) -->
  <g id="nodes">`;

  for (const n of sheetNodes) {
    // Mesmo símbolo IEC 60617 e mesmo rótulo do canvas (sem dados que o canvas não mostra).
    const rot = Number.isFinite(n.rotation) ? (n.rotation ?? 0) : 0;
    svg += `
    <g transform="translate(${n.position.x}, ${n.position.y})">
      <g transform="rotate(${rot})">${symbolSvgPaths(n.params.kind, "#f8fafc")}</g>
${labelSvg(n)}
    </g>`;
  }

  svg += `
  </g>${options.shortCircuit ? shortCircuitSvg(sheetNodes, options.shortCircuit) : ""}

  <g id="page-references" font-family="monospace" font-size="10" font-weight="bold" fill="#38bdf8">${groupPageReferences(
    pageReferences(fullDoc, sheet, pageId),
  )
    .map((r) => {
      const v = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] }[r.dir];
      const ex = r.x + v[0] * 18;
      const ey = r.y + v[1] * 18;
      const px = -v[1] * 5;
      const py = v[0] * 5;
      const tx = ex + v[0] * 12 + (r.dir === "left" ? -4 : 6);
      const ty = ey + v[1] * 12 + (r.dir === "up" ? -2 : r.dir === "down" ? 10 : 4);
      const anchor = r.dir === "left" ? ' text-anchor="end"' : "";
      return `<line x1="${r.x}" y1="${r.y}" x2="${ex}" y2="${ey}" stroke="#38bdf8" stroke-width="2"/><polygon points="${ex + px},${ey + py} ${ex - px},${ey - py} ${ex + v[0] * 8},${ey + v[1] * 8}"/><text x="${tx}" y="${ty}"${anchor}>${escapeSvgText(r.label)}</text>`;
    })
    .join("")}</g>
</svg>`;

  return svg;
}

export function exportDiagramSvg(
  doc: DiagramDoc,
  sheet: SheetKind,
  filename: string,
  pageId: string = DEFAULT_PAGE_ID,
): void {
  const svg = diagramToSvg(doc, sheet, pageId);
  const blob = new Blob([svg], { type: "image/svg+xml;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename.endsWith(".svg") ? filename : `${filename}.svg`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
