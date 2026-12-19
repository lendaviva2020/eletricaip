/**
 * Operações puras de edição do FB Electric Studio (páginas, ligações,
 * propriedades de bloco e monitoração online). Sem React, sem relógio global:
 * os componentes só chamam estas funções e gravam o resultado no store.
 */
import { createEmptyCompactProgramModel } from "../domain/migrations";
import { areSignalTypesCompatible } from "../domain/validation";
import type {
  CompactConnection,
  CompactNode,
  CompactParamValue,
  CompactProgramModel,
} from "../domain/types";
import { PRODUCT_NAME } from "../branding";

/** Programa inicial (vazio) usado quando o projeto ainda não tem Studio salvo. */
export function defaultStudioProgram(): CompactProgramModel {
  return createEmptyCompactProgramModel({
    id: "compact-prog-main",
    name: `${PRODUCT_NAME} Projeto`,
  });
}

export type EditResult =
  | { readonly ok: true; readonly model: CompactProgramModel }
  | { readonly ok: false; readonly error: string };

const PAGE_NAME_MAX = 60;
const INSTANCE_NAME_RE = /^[A-Za-z_][A-Za-z0-9_]{0,31}$/;
const COMMENT_MAX = 500;

function norm(s: string): string {
  return s.trim().toLocaleLowerCase("pt-BR");
}

function cleanText(s: string, max: number): string {
  // Remove caracteres de controle (exceto quebra de linha) e limita o tamanho.
  let clean = "";
  for (const ch of s) {
    const code = ch.codePointAt(0) ?? 0;
    if (ch === "\n" || (code >= 0x20 && code !== 0x7f)) clean += ch;
  }
  return clean.trim().slice(0, max);
}

/* ------------------------------------------------------------------ páginas */

/** Próximo nome livre "Página N" (não repete nome existente). */
export function nextPageName(model: Pick<CompactProgramModel, "pages">): string {
  const used = new Set(model.pages.map((p) => norm(p.name)));
  let n = model.pages.length + 1;
  while (used.has(norm(`Página ${n}`))) n++;
  return `Página ${n}`;
}

export function addPage(model: CompactProgramModel, pageId: string, name?: string): EditResult {
  if (model.pages.some((p) => p.id === pageId)) {
    return { ok: false, error: "Já existe uma página com este identificador." };
  }
  const finalName = cleanText(name ?? nextPageName(model), PAGE_NAME_MAX) || nextPageName(model);
  if (model.pages.some((p) => norm(p.name) === norm(finalName))) {
    return { ok: false, error: `Já existe uma página chamada "${finalName}".` };
  }
  const order = model.pages.reduce((m, p) => Math.max(m, p.order), -1) + 1;
  return {
    ok: true,
    model: {
      ...model,
      pages: [...model.pages, { id: pageId, name: finalName, order, gridCols: 24, gridRows: 20 }],
    },
  };
}

export function renamePage(model: CompactProgramModel, pageId: string, name: string): EditResult {
  const page = model.pages.find((p) => p.id === pageId);
  if (!page) return { ok: false, error: "Página não encontrada." };
  const finalName = cleanText(name, PAGE_NAME_MAX);
  if (!finalName) return { ok: false, error: "Informe um nome para a página." };
  if (model.pages.some((p) => p.id !== pageId && norm(p.name) === norm(finalName))) {
    return { ok: false, error: `Já existe uma página chamada "${finalName}".` };
  }
  if (finalName === page.name) return { ok: true, model };
  return {
    ok: true,
    model: {
      ...model,
      pages: model.pages.map((p) => (p.id === pageId ? { ...p, name: finalName } : p)),
    },
  };
}

/** Comentário da página (rede) — documentação IEC 61131-3 do trecho de lógica. */
export function setPageComment(
  model: CompactProgramModel,
  pageId: string,
  comment: string,
): EditResult {
  if (!model.pages.some((p) => p.id === pageId)) {
    return { ok: false, error: "Página não encontrada." };
  }
  const text = cleanText(comment, COMMENT_MAX);
  return {
    ok: true,
    model: {
      ...model,
      pages: model.pages.map((p) =>
        p.id === pageId ? { ...p, description: text || undefined } : p,
      ),
    },
  };
}

/** Exclui a página e tudo que está nela (blocos, ligações e posições). A última nunca. */
export function deletePage(model: CompactProgramModel, pageId: string): EditResult {
  if (!model.pages.some((p) => p.id === pageId)) {
    return { ok: false, error: "Página não encontrada." };
  }
  if (model.pages.length <= 1) {
    return { ok: false, error: "O programa precisa ter ao menos uma página." };
  }
  const removed = new Set(model.nodes.filter((n) => n.pageId === pageId).map((n) => n.id));
  const strip = <T>(bucket: Record<string, T>): Record<string, T> => {
    const out: Record<string, T> = {};
    for (const [k, v] of Object.entries(bucket)) if (!removed.has(k)) out[k] = v;
    return out;
  };
  const keptConnections = model.connections.filter(
    (c) => c.pageId !== pageId && !removed.has(c.fromNodeId) && !removed.has(c.toNodeId),
  );
  const keptConnIds = new Set(keptConnections.map((c) => c.id));
  const stripEdges = <T>(bucket: Record<string, T>): Record<string, T> => {
    const out: Record<string, T> = {};
    for (const [k, v] of Object.entries(bucket)) if (keptConnIds.has(k)) out[k] = v;
    return out;
  };
  const pages = model.pages
    .filter((p) => p.id !== pageId)
    .sort((a, b) => a.order - b.order)
    .map((p, i) => ({ ...p, order: i }));
  return {
    ok: true,
    model: {
      ...model,
      pages,
      nodes: model.nodes.filter((n) => n.pageId !== pageId),
      connections: keptConnections,
      layout: {
        fbd: strip(model.layout.fbd),
        lad: strip(model.layout.lad),
        edgesFbd: stripEdges(model.layout.edgesFbd),
        edgesLad: stripEdges(model.layout.edgesLad),
      },
    },
  };
}

/* ----------------------------------------------------------------- ligações */

export interface ConnectionRequest {
  readonly fromNodeId: string;
  readonly fromPortId: string;
  readonly toNodeId: string;
  readonly toPortId: string;
}

export type ConnectionCheck =
  | { readonly ok: true; readonly signalType: CompactConnection["signalType"] }
  | { readonly ok: false; readonly reason: string };

/**
 * Valida a ligação ANTES de criá-la: saída → entrada, mesma página, sem laço
 * no próprio bloco, tipos compatíveis (IEC 61131-3) e um único driver por entrada.
 */
export function checkConnection(
  model: CompactProgramModel,
  req: ConnectionRequest,
): ConnectionCheck {
  const from = model.nodes.find((n) => n.id === req.fromNodeId);
  const to = model.nodes.find((n) => n.id === req.toNodeId);
  if (!from || !to) return { ok: false, reason: "Bloco não encontrado." };
  if (from.id === to.id) {
    return { ok: false, reason: "Ligar um bloco nele mesmo cria laço sem memória." };
  }
  if (from.pageId !== to.pageId) {
    return { ok: false, reason: "Use conectores de página para ligar páginas diferentes." };
  }
  const out = from.outputs.find((p) => p.id === req.fromPortId);
  const inp = to.inputs.find((p) => p.id === req.toPortId);
  if (!out) return { ok: false, reason: "A origem precisa ser uma saída de bloco." };
  if (!inp) return { ok: false, reason: "O destino precisa ser uma entrada de bloco." };
  if (!areSignalTypesCompatible(out.signalType, inp.signalType)) {
    return {
      ok: false,
      reason: `Tipos incompatíveis: ${from.instanceName}.${out.name} (${out.signalType}) → ${to.instanceName}.${inp.name} (${inp.signalType}).`,
    };
  }
  const driven = model.connections.some((c) => c.toNodeId === to.id && c.toPortId === inp.id);
  if (driven) {
    return {
      ok: false,
      reason: `A entrada ${to.instanceName}.${inp.name} já está ligada. Exclua a ligação atual antes.`,
    };
  }
  return { ok: true, signalType: out.signalType };
}

export function addConnection(
  model: CompactProgramModel,
  req: ConnectionRequest,
  connectionId: string,
): EditResult {
  const check = checkConnection(model, req);
  if (!check.ok) return { ok: false, error: check.reason };
  const pageId = model.nodes.find((n) => n.id === req.fromNodeId)!.pageId;
  return {
    ok: true,
    model: {
      ...model,
      connections: [
        ...model.connections,
        { id: connectionId, pageId, ...req, signalType: check.signalType },
      ],
    },
  };
}

export function deleteConnections(
  model: CompactProgramModel,
  connectionIds: readonly string[],
): CompactProgramModel {
  if (connectionIds.length === 0) return model;
  const del = new Set(connectionIds);
  const edgesFbd: CompactProgramModel["layout"]["edgesFbd"] = {};
  for (const [k, v] of Object.entries(model.layout.edgesFbd)) if (!del.has(k)) edgesFbd[k] = v;
  return {
    ...model,
    connections: model.connections.filter((c) => !del.has(c.id)),
    layout: { ...model.layout, edgesFbd },
  };
}

/* ---------------------------------------------------------- propriedades */

export interface NodePropertiesPatch {
  readonly instanceName?: string;
  readonly comment?: string;
  readonly params?: Readonly<Record<string, string>>;
}

/** Converte o texto digitado no TIPO do parâmetro atual (nunca muda o tipo). */
function coerceParam(
  key: string,
  current: CompactParamValue,
  raw: string,
): { ok: true; value: CompactParamValue } | { ok: false; error: string } {
  if (typeof current === "boolean") {
    const v = raw.trim().toLowerCase();
    if (["true", "1", "sim", "verdadeiro"].includes(v)) return { ok: true, value: true };
    if (["false", "0", "nao", "não", "falso"].includes(v)) return { ok: true, value: false };
    return { ok: false, error: `"${key}" aceita apenas verdadeiro/falso.` };
  }
  if (typeof current === "number") {
    const n = Number(raw.trim().replace(",", "."));
    if (!raw.trim() || !Number.isFinite(n)) {
      return { ok: false, error: `"${key}" precisa ser um número.` };
    }
    return { ok: true, value: n };
  }
  return { ok: true, value: cleanText(raw, 120) };
}

export function updateNodeProperties(
  model: CompactProgramModel,
  nodeId: string,
  patch: NodePropertiesPatch,
): EditResult {
  const node = model.nodes.find((n) => n.id === nodeId);
  if (!node) return { ok: false, error: "Bloco não encontrado." };
  let next: CompactNode = node;

  if (patch.instanceName !== undefined) {
    const name = patch.instanceName.trim();
    if (!INSTANCE_NAME_RE.test(name)) {
      return {
        ok: false,
        error: "Nome inválido: use letras, números e _ (até 32), começando por letra.",
      };
    }
    if (
      model.nodes.some(
        (n) => n.id !== nodeId && n.instanceName.toUpperCase() === name.toUpperCase(),
      )
    ) {
      return { ok: false, error: `Já existe um bloco chamado "${name}".` };
    }
    const params = { ...next.params };
    // E/S: o endereço padrão acompanhava o nome — só renomeia se ainda era igual ao nome antigo.
    if (typeof params.address === "string" && params.address === node.instanceName) {
      params.address = name;
    }
    next = { ...next, instanceName: name, params };
  }

  if (patch.comment !== undefined) {
    const c = cleanText(patch.comment, COMMENT_MAX);
    next = { ...next, comment: c || undefined };
  }

  if (patch.params) {
    const params = { ...next.params };
    for (const [key, raw] of Object.entries(patch.params)) {
      if (!(key in node.params)) return { ok: false, error: `Parâmetro desconhecido: ${key}.` };
      const coerced = coerceParam(key, node.params[key]!, raw);
      if (!coerced.ok) return { ok: false, error: coerced.error };
      params[key] = coerced.value;
    }
    next = { ...next, params };
  }

  if (next === node) return { ok: true, model };
  return {
    ok: true,
    model: { ...model, nodes: model.nodes.map((n) => (n.id === nodeId ? next : n)) },
  };
}

/* ------------------------------------------------------ monitoração online */

export type LiveValue = boolean | number | string;

export interface NodeLiveValues {
  readonly inputs: Readonly<Record<string, LiveValue>>;
  readonly outputs: Readonly<Record<string, LiveValue>>;
}

export interface LiveFrameLike {
  readonly outputs: Readonly<Record<string, Readonly<Record<string, LiveValue>>>>;
}

/**
 * Valores ONLINE de cada pino da página, tirados do último scan do runtime:
 * saída = valor calculado pelo bloco; entrada = valor da saída que a alimenta.
 * Entrada sem ligação e sem valor no scan fica ausente (nunca inventada).
 * Chave = id da porta.
 */
export function computePinLiveValues(
  model: CompactProgramModel,
  frame: LiveFrameLike | null,
  pageId: string,
): Readonly<Record<string, NodeLiveValues>> {
  if (!frame) return {};
  const out: Record<string, NodeLiveValues> = {};
  const outputValue = (nodeId: string, portId: string): LiveValue | undefined => {
    const node = model.nodes.find((n) => n.id === nodeId);
    const port = node?.outputs.find((p) => p.id === portId);
    if (!port) return undefined;
    const bucket = frame.outputs[nodeId];
    return bucket?.[port.name] ?? bucket?.[port.id];
  };
  for (const node of model.nodes) {
    if (node.pageId !== pageId) continue;
    const outputs: Record<string, LiveValue> = {};
    for (const p of node.outputs) {
      const v = outputValue(node.id, p.id);
      if (v !== undefined) outputs[p.id] = v;
    }
    const inputs: Record<string, LiveValue> = {};
    for (const c of model.connections) {
      if (c.toNodeId !== node.id) continue;
      const v = outputValue(c.fromNodeId, c.fromPortId);
      if (v !== undefined) inputs[c.toPortId] = c.negatedTarget && typeof v === "boolean" ? !v : v;
    }
    out[node.id] = { inputs, outputs };
  }
  return out;
}

/** Formata o valor online para exibir no pino. */
export function formatLiveValue(v: LiveValue): string {
  if (typeof v === "boolean") return v ? "1" : "0";
  if (typeof v === "number") {
    if (!Number.isFinite(v)) return String(v);
    return Number.isInteger(v) ? String(v) : v.toFixed(2);
  }
  return v.length > 10 ? `${v.slice(0, 9)}…` : v;
}

/* ------------------------------------------------------ posição livre */

const BLOCK_W = 190;
const BLOCK_H = 130;
const GRID = 20;

/**
 * Posição livre mais próxima da preferida (espiral em grade), sem sobrepor
 * blocos da página. Antes blocos novos nasciam um em cima do outro.
 */
export function findFreeBlockPosition(
  model: Pick<CompactProgramModel, "nodes" | "layout">,
  pageId: string,
  preferred: { readonly x: number; readonly y: number },
): { x: number; y: number } {
  const snap = (v: number) => Math.round(v / GRID) * GRID;
  const occupied = model.nodes
    .filter((n) => n.pageId === pageId)
    .map((n) => model.layout.fbd[n.id])
    .filter((p): p is NonNullable<typeof p> => Boolean(p));
  const free = (x: number, y: number) =>
    occupied.every((o) => Math.abs(o.x - x) >= BLOCK_W || Math.abs(o.y - y) >= BLOCK_H);
  const x0 = snap(preferred.x);
  const y0 = snap(preferred.y);
  if (free(x0, y0)) return { x: x0, y: y0 };
  for (let ring = 1; ring <= 30; ring++) {
    for (let dy = -ring; dy <= ring; dy++) {
      for (let dx = -ring; dx <= ring; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== ring) continue;
        const x = x0 + dx * BLOCK_W;
        const y = y0 + dy * BLOCK_H;
        if (free(x, y)) return { x, y };
      }
    }
  }
  return { x: x0, y: y0 + (occupied.length + 1) * BLOCK_H };
}
