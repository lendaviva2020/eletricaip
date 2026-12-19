/**
 * Multipage FBD Editor for FB Electric Studio — virtualized for >1,000 blocks.
 * Shares canonical CompactProgramModel without compiling on visual drag moves.
 *
 * Editor: páginas (criar/renomear/comentar/excluir), biblioteca por clique,
 * toque ou arrastar, ligações validadas por tipo antes de criar, exclusão de
 * ligações, propriedades do bloco, monitoração online dos pinos e forçamento
 * somente na simulação.
 */
import { groupStudioLibrary, searchStudioLibrary } from "@/lib/compact-studio/editor/library";
import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import ReactFlow, {
  Background,
  Controls,
  Handle,
  MiniMap,
  Position,
  ReactFlowProvider,
  applyNodeChanges,
  useReactFlow,
  type Connection,
  type Edge,
  type EdgeChange,
  type Node,
  type NodeChange,
  type NodeProps,
  type NodeTypes,
} from "reactflow";
import "reactflow/dist/style.css";
import {
  Plus,
  Trash,
  ArrowUUpLeft,
  ArrowUUpRight,
  Copy,
  ClipboardText,
  AlignLeft,
  AlignTop,
  GridFour,
  PencilSimple,
  Play,
  Pause,
  ChatText,
  SlidersHorizontal,
} from "@phosphor-icons/react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/lib/i18n";
import type {
  CompactDiagnostic,
  CompactNode,
  CompactProgramModel,
} from "@/lib/compact-studio/domain/types";
import type { CompactRuntimeFrame } from "@/lib/compact-studio/runtime";
import {
  checkConnection,
  computePinLiveValues,
  formatLiveValue,
  renamePage,
  setPageComment,
  type LiveValue,
  type NodeLiveValues,
} from "@/lib/compact-studio/editor/fbd-editing";
import { CompactBlockGlyph } from "./compact-svg-symbols";
import { FbdPropertiesPanel } from "./fbd-properties-panel";

interface FbdNodeData {
  readonly compactNode: CompactNode;
  readonly live?: NodeLiveValues;
  readonly hasError?: boolean;
  readonly hasWarning?: boolean;
}

function LiveBadge({ value }: { readonly value: LiveValue | undefined }) {
  if (value === undefined) return null;
  return (
    <span
      className={`px-1 rounded text-[9px] ${
        value === true ? "bg-emerald-500/20 text-emerald-400" : "bg-muted text-muted-foreground"
      }`}
      data-testid="studio-live-value"
    >
      {formatLiveValue(value)}
    </span>
  );
}

const CompactFbdNodeCard = memo(function CompactFbdNodeCard({
  data,
  selected,
}: NodeProps<FbdNodeData>) {
  const { compactNode, live, hasError, hasWarning } = data;
  const address =
    compactNode.category === "io" && typeof compactNode.params.address === "string"
      ? compactNode.params.address
      : null;
  return (
    <div
      className={`rounded-md border bg-card/95 min-w-[168px] max-w-[240px] shadow-md transition-colors ${
        hasError
          ? "border-destructive ring-1 ring-destructive/50"
          : hasWarning
            ? "border-amber-500/80"
            : selected
              ? "border-primary ring-1 ring-primary/50"
              : "border-border"
      }`}
    >
      <div className="px-2.5 py-1 border-b border-border bg-muted/40 flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wide text-primary min-w-0">
          <CompactBlockGlyph category={compactNode.category} className="w-3.5 h-3.5 shrink-0" />
          <span className="truncate">{compactNode.blockType}</span>
        </div>
        <span className="font-mono text-[10px] text-muted-foreground truncate">
          {compactNode.instanceName}
          {address && address !== compactNode.instanceName ? ` · ${address}` : ""}
        </span>
      </div>

      <div className="p-2 flex justify-between gap-4 text-[10px] font-mono">
        <div className="flex flex-col gap-2">
          {compactNode.inputs.map((inp) => (
            <div key={inp.id} className="relative flex items-center gap-1.5 pl-1">
              <Handle
                type="target"
                position={Position.Left}
                id={inp.id}
                style={{
                  left: -12,
                  width: 10,
                  height: 10,
                  background: inp.signalType === "BOOL" ? "#38bdf8" : "#f59e0b",
                }}
              />
              <span className="text-foreground">{inp.negated ? `!${inp.name}` : inp.name}</span>
              <LiveBadge value={live?.inputs[inp.id]} />
            </div>
          ))}
        </div>

        <div className="flex flex-col gap-2 items-end">
          {compactNode.outputs.map((out) => (
            <div key={out.id} className="relative flex items-center gap-1.5 pr-1">
              <LiveBadge value={live?.outputs[out.id]} />
              <span className="text-foreground">{out.name}</span>
              <Handle
                type="source"
                position={Position.Right}
                id={out.id}
                style={{
                  right: -12,
                  width: 10,
                  height: 10,
                  background: out.signalType === "BOOL" ? "#22c55e" : "#f59e0b",
                }}
              />
            </div>
          ))}
        </div>
      </div>
      {compactNode.comment && (
        <div className="border-t border-border px-2 py-1 text-[10px] italic text-muted-foreground line-clamp-2">
          {compactNode.comment}
        </div>
      )}
    </div>
  );
});

const NODE_TYPES: NodeTypes = Object.freeze({
  compactBlock: CompactFbdNodeCard,
});

export interface CompactFbdCanvasProps {
  readonly model: CompactProgramModel;
  readonly activePageId: string;
  readonly selectedNodeIds: readonly string[];
  readonly liveFrame: CompactRuntimeFrame | null;
  readonly diagnostics: readonly CompactDiagnostic[];
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  readonly simRunning: boolean;
  readonly forcedNodes: Readonly<Record<string, boolean | number>>;
  readonly onToggleSim: () => void;
  readonly onForce: (nodeId: string, portName: string, value: boolean | null) => void;
  readonly onChangeModel: (next: CompactProgramModel, label: string) => void;
  readonly onSelectPage: (pageId: string) => void;
  readonly onAddPage: () => void;
  readonly onDeletePage: (pageId: string) => void;
  readonly onSelectNodes: (nodeIds: string[]) => void;
  readonly onMoveNodes: (positions: Record<string, { x: number; y: number }>) => void;
  readonly onConnectPorts: (conn: {
    fromNodeId: string;
    fromPortId: string;
    toNodeId: string;
    toPortId: string;
  }) => void;
  readonly onDeleteSelection: (nodeIds: readonly string[], edgeIds: readonly string[]) => void;
  readonly onCopy: () => void;
  readonly onPaste: () => void;
  readonly onUndo: () => void;
  readonly onRedo: () => void;
  readonly onAlign: (mode: "left" | "top" | "grid_snap") => void;
  readonly onAddBlock: (blockType: string, position?: { x: number; y: number }) => void;
}

const QUICK_PALETTE: readonly { readonly type: string; readonly label: string }[] = [
  { type: "INPUT_DI", label: "I (DI)" },
  { type: "OUTPUT_QO", label: "Q (DO)" },
  { type: "FLAG_M", label: "M" },
  { type: "AND", label: "AND" },
  { type: "OR", label: "OR" },
  { type: "NOT", label: "NOT" },
  { type: "SR", label: "SR" },
  { type: "RS", label: "RS" },
  { type: "TON", label: "TON" },
  { type: "TOF", label: "TOF" },
  { type: "TONR", label: "TONR" },
  { type: "R_TRIG", label: "R_TRIG" },
  { type: "PULSE_RELAY", label: "Pulso" },
  { type: "WEEKLY_TIMER", label: "Relógio Sem." },
  { type: "CTUD_COMPACT", label: "Contador" },
  { type: "ANALOG_THRESHOLD", label: "Limiar An." },
  { type: "PI_CONTROLLER", label: "PI" },
];

const DND_MIME = "application/x-fb-studio-block";

function isTypingTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el) return false;
  const tag = el.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || el.isContentEditable;
}

function FbdCanvasInner(props: CompactFbdCanvasProps) {
  const { t } = useI18n();
  const rf = useReactFlow();
  const canvasRef = useRef<HTMLDivElement>(null);
  const lastNodeSelectAt = useRef(0);
  const [searchFilter, setSearchFilter] = useState("");
  const [selectedEdgeIds, setSelectedEdgeIds] = useState<string[]>([]);
  const [dragOverlay, setDragOverlay] = useState<Record<string, { x: number; y: number }>>({});
  const [renaming, setRenaming] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [showComment, setShowComment] = useState(false);
  const [showProps, setShowProps] = useState(true);

  const activePage = props.model.pages.find((p) => p.id === props.activePageId);
  const [commentDraft, setCommentDraft] = useState(activePage?.description ?? "");
  useEffect(() => {
    setCommentDraft(activePage?.description ?? "");
    setConfirmDelete(false);
    setSelectedEdgeIds([]);
  }, [activePage?.id, activePage?.description]);

  const pageNodes = useMemo(
    () => props.model.nodes.filter((n) => n.pageId === props.activePageId),
    [props.model.nodes, props.activePageId],
  );

  const diagByNode = useMemo(() => {
    const map = new Map<string, { err: boolean; warn: boolean }>();
    for (const d of props.diagnostics) {
      if (!d.nodeId) continue;
      const cur = map.get(d.nodeId) ?? { err: false, warn: false };
      if (d.severity === "error") cur.err = true;
      if (d.severity === "warning") cur.warn = true;
      map.set(d.nodeId, cur);
    }
    return map;
  }, [props.diagnostics]);

  const liveValues = useMemo(
    () => computePinLiveValues(props.model, props.liveFrame, props.activePageId),
    [props.model, props.liveFrame, props.activePageId],
  );

  // Cache por bloco: durante a simulação o scan chega a cada ciclo; recriar o nó
  // do React Flow a cada quadro re-montava os tratadores de arraste e o clique
  // no bloco se perdia (não dava para selecionar/forçar durante a simulação).
  const nodeCache = useRef(new Map<string, { key: string; node: Node<FbdNodeData> }>());
  // Modo controlado: as medidas que o React Flow informa precisam voltar no nó;
  // sem elas, todo nó recriado nascia "não medido" (invisível) até mudar de tamanho.
  const [dims, setDims] = useState<Record<string, { width: number; height: number }>>({});
  const rfNodes = useMemo<Node<FbdNodeData>[]>(() => {
    const cache = nodeCache.current;
    const seen = new Set<string>();
    const list = pageNodes.map((n) => {
      seen.add(n.id);
      const pos = dragOverlay[n.id] ?? props.model.layout.fbd[n.id] ?? { x: 80, y: 80 };
      const dState = diagByNode.get(n.id);
      const selected = props.selectedNodeIds.includes(n.id);
      const live = liveValues[n.id];
      const d = dims[n.id];
      const key = JSON.stringify([pos.x, pos.y, selected, dState, live, d]);
      const prev = cache.get(n.id);
      if (prev && prev.key === key && prev.node.data.compactNode === n) return prev.node;
      const node: Node<FbdNodeData> = {
        id: n.id,
        type: "compactBlock",
        position: { x: pos.x, y: pos.y },
        selected,
        ...(d ? { width: d.width, height: d.height } : {}),
        data: { compactNode: n, live, hasError: dState?.err, hasWarning: dState?.warn },
      };
      cache.set(n.id, { key, node });
      return node;
    });
    for (const id of [...cache.keys()]) if (!seen.has(id)) cache.delete(id);
    return list;
  }, [
    pageNodes,
    props.model.layout.fbd,
    props.selectedNodeIds,
    liveValues,
    diagByNode,
    dragOverlay,
    dims,
  ]);

  const rfEdges = useMemo<Edge[]>(
    () =>
      props.model.connections
        .filter((c) => c.pageId === props.activePageId)
        .map((c) => {
          const v = liveValues[c.fromNodeId]?.outputs[c.fromPortId];
          const on = v === true;
          const selected = selectedEdgeIds.includes(c.id);
          return {
            id: c.id,
            source: c.fromNodeId,
            sourceHandle: c.fromPortId,
            target: c.toNodeId,
            targetHandle: c.toPortId,
            type: "smoothstep",
            selected,
            animated: props.simRunning && on,
            interactionWidth: 18,
            style: {
              stroke: selected ? "var(--primary)" : on ? "#22c55e" : undefined,
              strokeWidth: selected || on ? 2.5 : 1.5,
            },
          };
        }),
    [props.model.connections, props.activePageId, liveValues, selectedEdgeIds, props.simRunning],
  );

  const handleNodesChange = useCallback(
    (changes: NodeChange[]) => {
      const dragging: Record<string, { x: number; y: number }> = {};
      const finished: string[] = [];
      let selectionChanged = false;
      for (const ch of changes) {
        if (ch.type === "position") {
          if (ch.position) dragging[ch.id] = { x: ch.position.x, y: ch.position.y };
          if (ch.dragging === false) finished.push(ch.id);
        }
        if (ch.type === "select") selectionChanged = true;
        if (ch.type === "dimensions" && ch.dimensions) {
          const { width, height } = ch.dimensions;
          setDims((prev) =>
            prev[ch.id]?.width === width && prev[ch.id]?.height === height
              ? prev
              : { ...prev, [ch.id]: { width, height } },
          );
        }
      }
      // Durante o arraste só a sobreposição local muda; o modelo (e o histórico)
      // recebe UMA entrada no fim — antes cada pixel virava um passo de desfazer.
      if (Object.keys(dragging).length > 0) {
        setDragOverlay((prev) => ({ ...prev, ...dragging }));
      }
      if (finished.length > 0) {
        setDragOverlay((prev) => {
          const commit: Record<string, { x: number; y: number }> = {};
          for (const id of finished) {
            const p = dragging[id] ?? prev[id];
            if (p) commit[id] = p;
          }
          if (Object.keys(commit).length > 0) props.onMoveNodes(commit);
          const rest = { ...prev };
          for (const id of finished) delete rest[id];
          return rest;
        });
      }
      // O React Flow emite um "selected:false" espúrio logo após o clique no bloco
      // (modo controlado), o que fechava o painel de propriedades. Só seleções
      // positivas são aplicadas aqui; limpar é pelo clique no fundo ou Esc.
      if (selectionChanged && changes.some((c) => c.type === "select" && c.selected)) {
        lastNodeSelectAt.current = Date.now();
        const next = applyNodeChanges(changes, rfNodes);
        props.onSelectNodes(next.filter((n) => n.selected).map((n) => n.id));
      }
    },
    [rfNodes, props],
  );

  const handleEdgesChange = useCallback((changes: EdgeChange[]) => {
    setSelectedEdgeIds((prev) => {
      let next = [...prev];
      for (const ch of changes) {
        if (ch.type === "select") {
          next = ch.selected ? [...new Set([...next, ch.id])] : next.filter((id) => id !== ch.id);
        }
      }
      return next;
    });
  }, []);

  const handleConnect = useCallback(
    (conn: Connection) => {
      if (!conn.source || !conn.target || !conn.sourceHandle || !conn.targetHandle) return;
      const req = {
        fromNodeId: conn.source,
        fromPortId: conn.sourceHandle,
        toNodeId: conn.target,
        toPortId: conn.targetHandle,
      };
      const check = checkConnection(props.model, req);
      if (!check.ok) {
        toast.error("Ligação recusada", { description: check.reason });
        return;
      }
      props.onConnectPorts(req);
    },
    [props],
  );

  const isValidConnection = useCallback(
    (conn: Connection) =>
      Boolean(
        conn.source &&
        conn.target &&
        conn.sourceHandle &&
        conn.targetHandle &&
        checkConnection(props.model, {
          fromNodeId: conn.source,
          fromPortId: conn.sourceHandle,
          toNodeId: conn.target,
          toPortId: conn.targetHandle,
        }).ok,
      ),
    [props.model],
  );

  // Sem busca: atalhos mais usados. Com busca: TODA a biblioteca (IEC + compactos + E/S).
  const filteredPalette = useMemo(
    () =>
      searchFilter.trim()
        ? searchStudioLibrary(searchFilter).map((e) => ({ type: e.type, label: e.label }))
        : QUICK_PALETTE,
    [searchFilter],
  );
  const libraryGroups = useMemo(() => groupStudioLibrary(), []);

  /** Centro da área visível em coordenadas do diagrama (bloco novo nasce à vista). */
  const viewportCenter = useCallback((): { x: number; y: number } | undefined => {
    const el = canvasRef.current;
    if (!el) return undefined;
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) return undefined;
    const p = rf.screenToFlowPosition({ x: r.left + r.width / 2, y: r.top + r.height / 2 });
    // O workspace procura a posição livre mais próxima (sem sobrepor blocos).
    return { x: Math.round(p.x - 88), y: Math.round(p.y - 54) };
  }, [rf]);

  const addBlock = useCallback(
    (type: string) => props.onAddBlock(type, viewportCenter()),
    [props, viewportCenter],
  );

  // Página nova ou primeiro bloco: enquadra (antes o zoom ficava no máximo e o bloco fora da tela).
  // (a instância do React Flow muda de identidade entre renders: usar ref, senão
  // o enquadramento rodava a cada clique e o bloco "fugia" do ponteiro).
  const rfRef = useRef(rf);
  rfRef.current = rf;
  const prevCount = useRef(pageNodes.length);
  useEffect(() => {
    if (prevCount.current === 0 && pageNodes.length > 0) {
      requestAnimationFrame(() =>
        rfRef.current.fitView({ padding: 0.3, maxZoom: 1, duration: 200 }),
      );
    }
    prevCount.current = pageNodes.length;
  }, [pageNodes.length]);
  useEffect(() => {
    requestAnimationFrame(() => rfRef.current.fitView({ padding: 0.3, maxZoom: 1 }));
  }, [props.activePageId]);

  const deleteSelection = useCallback(() => {
    if (props.selectedNodeIds.length === 0 && selectedEdgeIds.length === 0) return;
    props.onDeleteSelection(props.selectedNodeIds, selectedEdgeIds);
    setSelectedEdgeIds([]);
  }, [props, selectedEdgeIds]);

  const onKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>) => {
      if (isTypingTarget(e.target)) return;
      const mod = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();
      if (mod && key === "z" && !e.shiftKey) {
        e.preventDefault();
        props.onUndo();
      } else if (mod && (key === "y" || (key === "z" && e.shiftKey))) {
        e.preventDefault();
        props.onRedo();
      } else if (mod && key === "c") {
        e.preventDefault();
        props.onCopy();
      } else if (mod && key === "v") {
        e.preventDefault();
        props.onPaste();
      } else if (mod && key === "a") {
        e.preventDefault();
        props.onSelectNodes(pageNodes.map((n) => n.id));
      } else if (e.key === "Delete" || e.key === "Backspace") {
        e.preventDefault();
        deleteSelection();
      } else if (e.key === "Escape") {
        props.onSelectNodes([]);
        setSelectedEdgeIds([]);
      } else if (key === "f" && !mod) {
        rf.fitView({ padding: 0.3, maxZoom: 1, duration: 200 });
      }
    },
    [props, pageNodes, deleteSelection, rf],
  );

  const commitRename = () => {
    if (!renaming) return;
    const r = renamePage(props.model, renaming, renameValue);
    setRenaming(null);
    if (!r.ok) {
      toast.error(r.error);
      return;
    }
    if (r.model !== props.model) props.onChangeModel(r.model, "Renomear página");
  };

  const commitComment = () => {
    if ((activePage?.description ?? "") === commentDraft.trim()) return;
    const r = setPageComment(props.model, props.activePageId, commentDraft);
    if (r.ok) props.onChangeModel(r.model, "Comentário da página");
    else toast.error(r.error);
  };

  const selectedNode =
    props.selectedNodeIds.length === 1
      ? pageNodes.find((n) => n.id === props.selectedNodeIds[0])
      : undefined;
  const nodesOnPage = pageNodes.length;

  return (
    <div
      className="flex flex-col h-full w-full min-h-0 outline-none"
      tabIndex={0}
      onKeyDown={onKeyDown}
      aria-label={t("compactStudio.fbdEditorAria") || "Editor FBD"}
      data-testid="studio-fbd-editor"
    >
      {/* Páginas + ações (uma linha rolável; no celular não ocupa duas linhas). */}
      <div className="flex flex-nowrap items-center gap-2 px-2 py-1 border-b border-border bg-panel text-xs overflow-x-auto scrollbar-none">
        <div className="flex items-center gap-1 shrink-0">
          {props.model.pages
            .slice()
            .sort((a, b) => a.order - b.order)
            .map((page) =>
              renaming === page.id ? (
                <input
                  key={page.id}
                  autoFocus
                  value={renameValue}
                  onChange={(e) => setRenameValue(e.target.value.slice(0, 60))}
                  onBlur={commitRename}
                  onKeyDown={(e) => {
                    e.stopPropagation();
                    if (e.key === "Enter") commitRename();
                    if (e.key === "Escape") setRenaming(null);
                  }}
                  className="h-7 w-36 rounded border border-primary bg-input px-2 text-xs"
                  aria-label="Nome da página"
                  data-testid="studio-page-rename-input"
                />
              ) : (
                <button
                  key={page.id}
                  type="button"
                  onClick={() => props.onSelectPage(page.id)}
                  onDoubleClick={() => {
                    setRenaming(page.id);
                    setRenameValue(page.name);
                  }}
                  title={page.description ? `${page.name} — ${page.description}` : page.name}
                  className={`h-7 max-w-[160px] truncate px-2.5 rounded text-xs font-medium transition-colors ${
                    page.id === props.activePageId
                      ? "bg-primary text-primary-foreground"
                      : "bg-muted/50 text-muted-foreground hover:text-foreground"
                  }`}
                  data-testid={`studio-page-tab-${page.id}`}
                >
                  {page.name}
                </button>
              ),
            )}
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={props.onAddPage}
            title="Nova página"
            aria-label="Nova página"
            data-testid="studio-add-page"
          >
            <Plus className="w-3.5 h-3.5" />
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => {
              setRenaming(props.activePageId);
              setRenameValue(activePage?.name ?? "");
            }}
            title="Renomear página"
            aria-label="Renomear página"
            data-testid="studio-rename-page"
          >
            <PencilSimple className="w-3.5 h-3.5" />
          </Button>
          <Button
            type="button"
            size="sm"
            variant={showComment ? "secondary" : "ghost"}
            onClick={() => setShowComment((s) => !s)}
            title="Comentário da página"
            aria-label="Comentário da página"
            aria-pressed={showComment}
            data-testid="studio-page-comment-toggle"
          >
            <ChatText className="w-3.5 h-3.5" />
          </Button>
          {confirmDelete ? (
            <span className="flex items-center gap-1 rounded border border-destructive/50 px-1.5 py-0.5">
              <span className="text-[11px] text-destructive whitespace-nowrap">
                Excluir página{nodesOnPage ? ` e ${nodesOnPage} bloco(s)` : ""}?
              </span>
              <Button
                type="button"
                size="sm"
                variant="destructive"
                className="h-7 px-2 text-[11px]"
                onClick={() => {
                  setConfirmDelete(false);
                  props.onDeletePage(props.activePageId);
                }}
                data-testid="studio-delete-page-confirm"
              >
                Excluir
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="h-7 px-2 text-[11px]"
                onClick={() => setConfirmDelete(false)}
              >
                Cancelar
              </Button>
            </span>
          ) : (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={props.model.pages.length <= 1}
              onClick={() => setConfirmDelete(true)}
              title={
                props.model.pages.length <= 1
                  ? "O programa precisa ter ao menos uma página"
                  : "Excluir página"
              }
              aria-label="Excluir página"
              data-testid="studio-delete-page"
            >
              <Trash className="w-3.5 h-3.5 text-destructive" />
            </Button>
          )}
        </div>

        <div className="mx-1 h-5 w-px shrink-0 bg-border" />

        <div className="flex items-center gap-1 shrink-0">
          <Button
            type="button"
            size="sm"
            variant={props.simRunning ? "default" : "outline"}
            onClick={props.onToggleSim}
            title={props.simRunning ? "Pausar simulação" : "Simular e monitorar online"}
            className="gap-1"
            data-testid="studio-toggle-sim"
          >
            {props.simRunning ? (
              <Pause className="w-3.5 h-3.5" />
            ) : (
              <Play className="w-3.5 h-3.5" />
            )}
            <span className="text-[11px]">{props.simRunning ? "Pausar" : "Simular"}</span>
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={!props.canUndo}
            onClick={props.onUndo}
            title="Desfazer (Ctrl+Z)"
            aria-label="Desfazer"
          >
            <ArrowUUpLeft className="w-3.5 h-3.5" />
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={!props.canRedo}
            onClick={props.onRedo}
            title="Refazer (Ctrl+Y)"
            aria-label="Refazer"
          >
            <ArrowUUpRight className="w-3.5 h-3.5" />
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={props.selectedNodeIds.length === 0}
            onClick={() => {
              props.onCopy();
              toast.success(`${props.selectedNodeIds.length} bloco(s) copiado(s)`);
            }}
            title="Copiar (Ctrl+C)"
            aria-label="Copiar"
          >
            <Copy className="w-3.5 h-3.5" />
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={props.onPaste}
            title="Colar (Ctrl+V)"
            aria-label="Colar"
          >
            <ClipboardText className="w-3.5 h-3.5" />
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={props.selectedNodeIds.length < 2}
            onClick={() => props.onAlign("left")}
            title="Alinhar à esquerda (2+ blocos)"
            aria-label="Alinhar à esquerda"
          >
            <AlignLeft className="w-3.5 h-3.5" />
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={props.selectedNodeIds.length < 2}
            onClick={() => props.onAlign("top")}
            title="Alinhar ao topo (2+ blocos)"
            aria-label="Alinhar ao topo"
          >
            <AlignTop className="w-3.5 h-3.5" />
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={props.selectedNodeIds.length === 0}
            onClick={() => props.onAlign("grid_snap")}
            title="Alinhar à grade"
            aria-label="Alinhar à grade"
          >
            <GridFour className="w-3.5 h-3.5" />
          </Button>
          <Button
            type="button"
            size="sm"
            variant={showProps ? "secondary" : "ghost"}
            onClick={() => setShowProps((s) => !s)}
            title="Painel de propriedades"
            aria-label="Painel de propriedades"
            aria-pressed={showProps}
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={props.selectedNodeIds.length === 0 && selectedEdgeIds.length === 0}
            onClick={deleteSelection}
            title="Excluir seleção (Delete) — blocos e ligações"
            aria-label="Excluir seleção"
            data-testid="studio-delete-selection"
          >
            <Trash className="w-3.5 h-3.5 text-destructive" />
          </Button>
        </div>
      </div>

      {showComment && (
        <div className="flex items-start gap-2 border-b border-border bg-background/60 px-3 py-1.5">
          <ChatText className="mt-1.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" />
          <textarea
            value={commentDraft}
            onChange={(e) => setCommentDraft(e.target.value.slice(0, 500))}
            onBlur={commitComment}
            onKeyDown={(e) => e.stopPropagation()}
            rows={2}
            placeholder="Comentário desta página (o que esta lógica faz, intertravamentos, referências)"
            className="w-full resize-y rounded border border-border bg-input px-2 py-1 text-xs"
            aria-label="Comentário da página"
            data-testid="studio-page-comment"
          />
        </div>
      )}

      {/* Biblioteca: clique/toque adiciona no centro da tela; no desktop também arrasta. */}
      <div className="flex items-center gap-1.5 px-2 py-1 border-b border-border bg-background/60 overflow-x-auto scrollbar-none">
        <input
          type="search"
          value={searchFilter}
          onChange={(e) => setSearchFilter(e.target.value.slice(0, 60))}
          onKeyDown={(e) => e.stopPropagation()}
          placeholder={t("compactStudio.searchBlock") || "Buscar bloco"}
          aria-label={t("compactStudio.searchBlock") || "Buscar bloco"}
          className="h-7 w-32 shrink-0 px-2 text-[11px] rounded border border-border bg-input font-mono"
          data-testid="studio-block-search"
        />
        <select
          aria-label="Biblioteca completa de blocos"
          title="Biblioteca completa de blocos"
          value=""
          onChange={(e) => {
            if (e.target.value) addBlock(e.target.value);
          }}
          className="h-7 max-w-[150px] px-1 text-[11px] rounded border border-border bg-input shrink-0"
          data-testid="studio-library-select"
        >
          <option value="">Biblioteca…</option>
          {libraryGroups.map(([category, entries]) => (
            <optgroup key={category} label={category}>
              {entries.map((e) => (
                <option key={e.type} value={e.type} title={e.description}>
                  {e.label}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
        {searchFilter.trim() && filteredPalette.length === 0 && (
          <span className="text-[11px] text-muted-foreground whitespace-nowrap">
            Nenhum bloco encontrado.
          </span>
        )}
        {filteredPalette.map((item) => (
          <Button
            key={item.type}
            type="button"
            size="sm"
            variant="outline"
            draggable
            onDragStart={(e) => {
              e.dataTransfer.setData(DND_MIME, item.type);
              e.dataTransfer.effectAllowed = "copy";
            }}
            onClick={() => addBlock(item.type)}
            title="Clique para inserir no centro da tela ou arraste para o diagrama"
            className="h-7 px-2 text-[11px] font-mono shrink-0"
            data-testid={`studio-palette-${item.type}`}
          >
            + {item.label}
          </Button>
        ))}
      </div>

      <div className="relative flex flex-1 min-h-0">
        <div
          ref={canvasRef}
          className="relative flex-1 min-w-0"
          onDragOver={(e) => {
            if (e.dataTransfer.types.includes(DND_MIME)) {
              e.preventDefault();
              e.dataTransfer.dropEffect = "copy";
            }
          }}
          onDrop={(e) => {
            const type = e.dataTransfer.getData(DND_MIME);
            if (!type) return;
            e.preventDefault();
            const p = rf.screenToFlowPosition({ x: e.clientX, y: e.clientY });
            props.onAddBlock(type, { x: Math.round(p.x - 88), y: Math.round(p.y - 20) });
          }}
          data-testid="studio-fbd-canvas"
        >
          {rfNodes.length === 0 && (
            <div
              className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center p-6"
              data-testid="studio-empty-page"
            >
              <p className="max-w-xs text-center text-xs text-muted-foreground">
                Página vazia. Toque ou arraste um bloco da biblioteca acima, ou use “Gerar do
                unifilar”. Ligue uma saída (direita) a uma entrada (esquerda).
              </p>
            </div>
          )}
          <ReactFlow
            nodes={rfNodes}
            edges={rfEdges}
            nodeTypes={NODE_TYPES}
            onNodesChange={handleNodesChange}
            onEdgesChange={handleEdgesChange}
            onConnect={handleConnect}
            isValidConnection={isValidConnection}
            onPaneClick={() => {
              // O navegador às vezes entrega o clique do bloco ao fundo (o cartão
              // re-renderiza entre mousedown e mouseup): ignora logo após selecionar.
              if (Date.now() - lastNodeSelectAt.current < 400) return;
              setSelectedEdgeIds([]);
              if (props.selectedNodeIds.length > 0) props.onSelectNodes([]);
            }}
            onlyRenderVisibleElements={true}
            deleteKeyCode={null}
            snapToGrid={true}
            snapGrid={[20, 20]}
            minZoom={0.15}
            maxZoom={2}
            fitView
            fitViewOptions={{ padding: 0.3, maxZoom: 1 }}
            proOptions={{ hideAttribution: true }}
          >
            <Background gap={20} size={1} />
            <Controls showInteractive={false} />
            {/* Minimapa só em telas médias+: no celular ocupava metade da área útil. */}
            {rfNodes.length > 0 && (
              <MiniMap
                position="top-right"
                pannable
                zoomable
                className="!hidden md:!block"
                style={{ background: "var(--card)", width: 160, height: 100 }}
                nodeColor="var(--muted-foreground)"
                maskColor="rgba(0,0,0,0.45)"
              />
            )}
          </ReactFlow>
        </div>

        {selectedNode && showProps && (
          <div className="absolute inset-x-0 bottom-0 z-20 max-h-[55%] border-t border-border shadow-lg md:inset-x-auto md:inset-y-0 md:right-0 md:max-h-none md:w-72 md:border-l md:border-t-0">
            <FbdPropertiesPanel
              model={props.model}
              node={selectedNode}
              live={liveValues[selectedNode.id]}
              simulating={props.simRunning}
              forced={props.forcedNodes}
              onChangeModel={props.onChangeModel}
              onForce={props.onForce}
              onClose={() => setShowProps(false)}
            />
          </div>
        )}
      </div>
    </div>
  );
}

export const CompactFbdCanvas: React.FC<CompactFbdCanvasProps> = (props) => (
  <ReactFlowProvider>
    <FbdCanvasInner {...props} />
  </ReactFlowProvider>
);
