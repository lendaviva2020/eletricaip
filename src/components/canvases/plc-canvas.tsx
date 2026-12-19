import { useState, useEffect, useMemo, useRef, useCallback } from "react";
import { LazyMonacoEditor as Editor } from "./lazy";
import {
  Cpu,
  Memory,
  Graph,
  Pulse,
  Plus,
  Trash,
  CodeBlock,
  Table,
  SlidersHorizontal,
  GridFour,
  Play,
  Terminal,
  DownloadSimple,
  ArrowSquareOut,
  ArrowCounterClockwise,
  ArrowClockwise,
  TreeStructure,
  X,
} from "@phosphor-icons/react";
import { toast } from "sonner";
import { usePlcStore } from "@/lib/plc/store";
import type { PlcProgramBlock, ProgramLang } from "@/lib/plc/types";
import { useEditorStore, type EditorTag } from "@/lib/editor/store";
import { useUnifiedProjectStore } from "@/lib/model/unified-store";
import { compileProgram } from "@/lib/ladder/compiler";
import {
  ensurePlcBlockPage,
  useStudioNavigation,
} from "@/lib/compact-studio/integration/plc-block-pages";
import { currentStudioModel } from "@/lib/compact-studio/integration/legacy-fbd-migration";
import { studioToStructuredText } from "@/lib/compact-studio/runtime/structured-text";
import { downloadPlcOpenXml } from "@/lib/plc/plcopen-export";
import { hardwareTotals } from "@/lib/plc/io-addressing";
import {
  freeChannels,
  isIecIdentifier,
  nextBlockNumber,
  validatePlcProject,
} from "@/lib/plc/validation";
import type { LadderRung } from "@/lib/ladder/types";
import type { Icon } from "@phosphor-icons/react";
import { RuntimePanel } from "@/components/plc/runtime-panel";
import { PlcHardwareTab } from "@/components/plc/plc-hardware-tab";
import { PlcVariablesTab } from "@/components/plc/plc-variables-tab";
import { PlcXrefTab } from "@/components/plc/plc-xref-tab";
import { IssueList } from "@/components/plc/plc-property-panel";

const LANG_LABELS: Record<ProgramLang, string> = { ladder: "LAD", fbd: "FBD", st: "ST" };

const TABS = [
  { id: "dashboard" as const, icon: Pulse, label: "Painel" },
  { id: "hardware" as const, icon: SlidersHorizontal, label: "Hardware" },
  { id: "variables" as const, icon: Table, label: "Variáveis" },
  { id: "blocks" as const, icon: CodeBlock, label: "Blocos" },
  { id: "xref" as const, icon: TreeStructure, label: "Ref. cruzada" },
  { id: "runtime" as const, icon: Cpu, label: "Runtime" },
];

const BLOCK_TYPE_LABEL: Record<PlcProgramBlock["type"], string> = {
  OB: "OB · organização (chamado pelo ciclo)",
  FC: "FC · função (sem memória)",
  FB: "FB · bloco de função (com memória)",
  DB: "DB · bloco de dados",
};

function badgeClass(type: PlcProgramBlock["type"]): string {
  return type === "OB"
    ? "bg-[#3fb6d6]/20 text-[#3fb6d6]"
    : type === "FC"
      ? "bg-[#5fd699]/20 text-[#5fd699]"
      : type === "FB"
        ? "bg-[#f3c44b]/20 text-[#f3c44b]"
        : "bg-[#9bb6ff]/20 text-[#9bb6ff]";
}

function isTypingTarget(el: EventTarget | null): boolean {
  if (!(el instanceof HTMLElement)) return false;
  if (el.isContentEditable) return true;
  const tag = el.tagName;
  return (
    tag === "INPUT" ||
    tag === "TEXTAREA" ||
    tag === "SELECT" ||
    el.closest(".monaco-editor") !== null
  );
}

export function PlcCanvas() {
  // Seletores por campo (zustand): sem isto o componente assina o store inteiro
  // e re-renderiza a cada alteração de qualquer parte do projeto do CLP.
  const project = usePlcStore((s) => s.project);
  const activeTab = usePlcStore((s) => s.activeTab);
  const activeBlockId = usePlcStore((s) => s.activeBlockId);
  const setActiveTab = usePlcStore((s) => s.setActiveTab);
  const setActiveBlock = usePlcStore((s) => s.setActiveBlock);
  const select = usePlcStore((s) => s.select);
  const recordUndo = usePlcStore((s) => s.recordUndo);
  const undo = usePlcStore((s) => s.undo);
  const redo = usePlcStore((s) => s.redo);
  const canUndo = usePlcStore((s) => s.past.length > 0);
  const canRedo = usePlcStore((s) => s.future.length > 0);
  const addBlock = usePlcStore((s) => s.addBlock);
  const updateBlock = usePlcStore((s) => s.updateBlock);
  const removeBlock = usePlcStore((s) => s.removeBlock);
  const setCycleTime = usePlcStore((s) => s.setCycleTime);

  const activeBlock = project.programBlocks.find((b) => b.id === activeBlockId);
  const totals = useMemo(() => hardwareTotals(project.rack), [project.rack]);
  const free = useMemo(() => freeChannels(project), [project]);
  const issues = useMemo(() => validatePlcProject(project), [project]);
  const errorCount = issues.filter((i) => i.level === "error").length;

  // Desfazer/refazer (Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y) fora de campos de texto.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || isTypingTarget(e.target)) return;
      const k = e.key.toLowerCase();
      if (k === "z" && !e.shiftKey) {
        e.preventDefault();
        undo();
      } else if ((k === "z" && e.shiftKey) || k === "y") {
        e.preventDefault();
        redo();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [undo, redo]);

  const [stCode, setStCode] = useState("");
  useEffect(() => {
    if (activeBlock) setStCode(activeBlock.code);
  }, [activeBlock]);

  const handleStChange = (val: string | undefined) => {
    const code = val ?? "";
    setStCode(code);
    if (activeBlock) updateBlock(activeBlock.id, { code });
  };

  // Build editor tags from PLC variables for block-scoped editing
  const buildBlockEditorTags = useCallback(
    (block?: PlcProgramBlock): Record<string, EditorTag> => {
      // Start with global PLC variables
      const tags: Record<string, EditorTag> = {};
      for (const v of project.variables) {
        tags[v.id] = {
          id: v.id,
          name: v.name || v.address || v.id,
          type:
            v.type === "BOOL"
              ? "BOOL"
              : v.type === "REAL"
                ? "REAL"
                : v.type === "STRING"
                  ? "STRING"
                  : "INT",
          value: v.initialValue ?? (v.type === "BOOL" ? false : 0),
          forced: false,
        };
      }
      // Block-local tags from ladder definition (if any)
      if (block?.ladder?.rungs) {
        for (const rung of block.ladder.rungs as LadderRung[]) {
          for (const row of rung?.cells ?? []) {
            for (const cell of row ?? []) {
              if (cell?.operand && cell.operand !== "&nbsp;" && !tags[cell.operand]) {
                tags[cell.operand] = {
                  id: cell.operand,
                  name: cell.operand,
                  type: "BOOL",
                  value: false,
                  forced: false,
                };
              }
            }
          }
        }
      }
      return tags;
    },
    [project.variables],
  );

  /**
   * Garante a página do bloco no FB Electric Studio; traz o FBD antigo do bloco
   * e só então descarta o snapshot antigo. Falha de validação não perde dados.
   */
  const ensureStudioPageFor = useCallback(
    (block: PlcProgramBlock): string | null => {
      try {
        const res = ensurePlcBlockPage(currentStudioModel(), block);
        if (res.changed) useUnifiedProjectStore.getState().setCompactStudioProgram(res.model);
        if (res.importedLegacy) updateBlock(block.id, { fbd: undefined });
        return res.pageId;
      } catch (err) {
        console.warn("[PLC] página do FB Electric Studio indisponível:", err);
        toast.error("Não foi possível abrir o bloco no FB Electric Studio.");
        return null;
      }
    },
    [updateBlock],
  );

  // #PLC-01 — Bridge PLC ↔ Editor: persist outgoing block snapshot, hydrate incoming
  const hydrateEditor = useEditorStore((s) => s.hydrateSnapshot);
  const setActiveMode = useEditorStore((s) => s.setActiveMode);
  const prevBlockIdRef = useRef<string | null>(null);

  useEffect(() => {
    const editorState = useEditorStore.getState();
    const prevId = prevBlockIdRef.current;

    // FloppyDisk outgoing block state
    if (prevId && prevId !== activeBlockId) {
      const prev = project.programBlocks.find((b) => b.id === prevId);
      // Blocos FBD não precisam ser salvos aqui: vivem como página do FB Electric Studio.
      if (prev?.language === "ladder") {
        updateBlock(prevId, { ladder: { rungs: editorState.rungs } });
      }
    }

    // Hydrate incoming block state — sem apagar o estado das outras linguagens
    // (hydrateSnapshot zera o que não for informado) nem o trabalho ainda não
    // salvo do bloco ao qual o editor Ladder/FBD está vinculado.
    if (activeBlock) {
      const unified = useUnifiedProjectStore.getState();
      const boundLadderId = unified.doc.plc.activeLadderBlockId;
      const boundFbdId = unified.doc.plc.activeFbdBlockId;
      unified.setActiveProgramBlock(activeBlock.id);

      const blockTags = buildBlockEditorTags(activeBlock);
      if (activeBlock.language === "ladder") {
        const stored = (activeBlock.ladder?.rungs ?? []) as LadderRung[];
        const keepEditor =
          stored.length === 0 && editorState.rungs.length > 0 && boundLadderId === activeBlock.id;
        hydrateEditor({
          rungs: keepEditor ? editorState.rungs : stored,
          fbdNodes: editorState.fbdNodes,
          fbdEdges: editorState.fbdEdges,
          fbdSim: editorState.fbdSim,
          editorTags: blockTags,
        });
      } else if (activeBlock.language === "fbd") {
        ensureStudioPageFor(activeBlock);
      }
    }

    prevBlockIdRef.current = activeBlockId;
    // Só reidrata quando o bloco ativo muda. `project.programBlocks` é mutado
    // por este mesmo efeito (e pela ponte editor → modelo); incluí-lo causaria
    // re-hidratações em cascata.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeBlockId]);

  // #PLC-02 — Compile current block (Ladder/FBD → ST), persist into block.code
  const handleCompile = () => {
    if (!activeBlock) return;
    const editorState = useEditorStore.getState();

    if (activeBlock.language === "ladder") {
      const code = compileProgram(editorState.rungs, "ST");
      updateBlock(activeBlock.id, {
        code,
        ladder: { rungs: editorState.rungs },
      });
      setStCode(code);
      toast.success(`${activeBlock.name}: ${editorState.rungs.length} rungs compilados → ST`);
    } else if (activeBlock.language === "fbd") {
      const pageId = ensureStudioPageFor(activeBlock);
      if (!pageId) return;
      const st = studioToStructuredText(currentStudioModel(), {
        pageId,
        programName: activeBlock.name,
      });
      updateBlock(activeBlock.id, { code: st.code });
      setStCode(st.code);
      if (st.diagnostics.length > 0) {
        toast.warning(`${activeBlock.name}: ${st.diagnostics.length} erro(s) — veja o ST gerado`);
      } else {
        toast.success(`${activeBlock.name}: ${st.blockCount} blocos FBD compilados → ST`);
      }
    } else if (activeBlock.language === "st") {
      toast.info("Bloco já é Structured Text — nada a compilar");
    }
  };

  const openInCanvas = () => {
    if (!activeBlock) return;
    if (activeBlock.language === "ladder") setActiveMode("ladder");
    else if (activeBlock.language === "fbd") {
      const pageId = ensureStudioPageFor(activeBlock);
      if (!pageId) return;
      useStudioNavigation.getState().requestPage(pageId);
      setActiveMode("compactStudio");
    } else toast.info("Bloco ST é editado aqui mesmo");
  };

  const [newBlock, setNewBlock] = useState<{
    type: PlcProgramBlock["type"];
    name: string;
    language: ProgramLang;
  } | null>(null);
  const newBlockError = (() => {
    if (!newBlock) return null;
    const n = newBlock.name.trim();
    if (!n) return "Informe o nome.";
    if (!isIecIdentifier(n)) return "Nome inválido (letras, números e _; sem espaço).";
    if (project.programBlocks.some((b) => b.name.toUpperCase() === n.toUpperCase()))
      return "Já existe um bloco com esse nome.";
    return null;
  })();

  const createBlock = () => {
    if (!newBlock || newBlockError) return;
    const number = nextBlockNumber(project.programBlocks, newBlock.type);
    const id = `pb-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    recordUndo();
    addBlock({
      id,
      name: newBlock.name.trim(),
      type: newBlock.type,
      number,
      language: newBlock.type === "DB" ? "st" : newBlock.language,
      code: "",
      comment: "",
    });
    setActiveBlock(id);
    select({ kind: "block", id });
    setNewBlock(null);
  };

  const deleteBlock = (b: PlcProgramBlock) => {
    const hasContent =
      (b.code ?? "").trim() !== "" || (Array.isArray(b.ladder?.rungs) && b.ladder.rungs.length > 0);
    if (
      hasContent &&
      typeof window !== "undefined" &&
      !window.confirm(`Excluir ${b.type}${b.number} ${b.name}? O conteúdo do bloco será perdido.`)
    ) {
      return;
    }
    recordUndo();
    removeBlock(b.id);
  };

  const cpu = project.rack.modules.find((m) => m.category === "cpu");
  const rungCount = Array.isArray(activeBlock?.ladder?.rungs) ? activeBlock.ladder.rungs.length : 0;

  return (
    <div className="relative h-full w-full flex flex-col bg-[--canvas-bg]">
      {/* Resumo do CLP no fluxo da página. */}
      <div
        className="flex flex-wrap items-center gap-x-3 gap-y-0.5 border-b border-border px-3 py-1.5 font-mono text-[11px] text-foreground/90"
        data-testid="plc-summary"
      >
        <span className="text-[9px] uppercase tracking-[0.18em] text-muted-foreground">
          Editor CLP
        </span>
        <span>
          {cpu ? cpu.label : "CPU não definida"} · {project.rack.modules.length} módulos
        </span>
        <span>
          {totals.di} DI · {totals.do} DO · {totals.ai} AI · {totals.ao} AO
        </span>
        <span>{project.programBlocks.length} blocos</span>
        {issues.length > 0 && (
          <button
            type="button"
            onClick={() => setActiveTab("dashboard")}
            className={`min-h-8 ${errorCount > 0 ? "text-destructive" : "text-amber-500"}`}
          >
            {errorCount} erro(s) · {issues.length - errorCount} aviso(s)
          </button>
        )}
        <span className="ml-auto flex items-center gap-1">
          <button
            type="button"
            onClick={() => downloadPlcOpenXml(project)}
            data-tour="plc-export"
            title="Exportar projeto PLCopen XML (IEC 61131-10)"
            className="flex shrink-0 h-8 items-center gap-1.5 px-2.5 py-1 rounded border border-border bg-card/60 text-[10px] font-mono uppercase tracking-wider hover:bg-accent text-muted-foreground hover:text-foreground cursor-pointer"
          >
            <DownloadSimple className="h-3 w-3" /> PLCopen XML
          </button>
          <button
            type="button"
            aria-label="Desfazer"
            title="Desfazer (Ctrl+Z)"
            disabled={!canUndo}
            onClick={undo}
            className="h-8 w-8 inline-flex items-center justify-center rounded hover:bg-accent disabled:opacity-30"
          >
            <ArrowCounterClockwise className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            aria-label="Refazer"
            title="Refazer (Ctrl+Y)"
            disabled={!canRedo}
            onClick={redo}
            className="h-8 w-8 inline-flex items-center justify-center rounded hover:bg-accent disabled:opacity-30"
          >
            <ArrowClockwise className="h-3.5 w-3.5" />
          </button>
        </span>
      </div>

      {/* Abas */}
      <div className="flex items-center gap-0.5 overflow-x-auto px-3 pt-1 border-b border-border bg-card/20 scrollbar-thin">
        {TABS.map((tab) => (
          <button
            key={tab.id}
            type="button"
            data-tour={`plc-tab-${tab.id}`}
            onClick={() => setActiveTab(tab.id)}
            className={`flex shrink-0 min-h-9 items-center gap-1.5 px-3 py-2 text-[10px] font-mono uppercase tracking-wider cursor-pointer border-b-2 transition-colors ${
              activeTab === tab.id
                ? "border-primary text-primary bg-primary/5"
                : "border-transparent text-muted-foreground hover:text-foreground hover:bg-accent/20"
            }`}
          >
            <tab.icon className="h-3 w-3" />
            {tab.label}
          </button>
        ))}
      </div>

      {/* Conteúdo */}
      <div className="flex-1 min-h-0 overflow-auto p-3 sm:p-4">
        {activeTab === "dashboard" && (
          <div className="space-y-4" data-testid="plc-dashboard">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 sm:gap-4">
              <StatCard
                icon={Cpu}
                label="CPU"
                value={cpu?.label ?? "Não configurada"}
                sub={
                  <label className="inline-flex items-center gap-1">
                    Ciclo configurado:
                    <input
                      type="number"
                      aria-label="Tempo de ciclo (ms)"
                      min={1}
                      max={10000}
                      value={project.cycleTimeMs}
                      onFocus={recordUndo}
                      onChange={(e) => {
                        const n = Number(e.target.value);
                        if (Number.isFinite(n) && n > 0) setCycleTime(n);
                      }}
                      className="h-8 w-20 px-1.5 rounded border border-border bg-input font-mono text-[11px] outline-none focus:border-primary"
                    />
                    ms
                  </label>
                }
              />
              <StatCard
                icon={Memory}
                label="Hardware"
                value={`${project.rack.modules.length} módulos`}
                sub={`Livres: ${free.di}/${totals.di} DI · ${free.do}/${totals.do} DO · ${free.ai}/${totals.ai} AI · ${free.ao}/${totals.ao} AO`}
              />
              <StatCard
                icon={Graph}
                label="Programa"
                value={`${project.programBlocks.length} blocos`}
                sub={`${project.variables.length} variáveis`}
              />
            </div>
            <div className="rounded-md border border-border glass p-4">
              <div className="text-[11px] font-mono font-bold text-muted-foreground uppercase mb-3 flex items-center gap-2">
                <Terminal className="h-3.5 w-3.5 text-primary" /> Verificação do projeto
              </div>
              {project.rack.modules.length === 0 && (
                <p className="mb-2 text-[11px] text-muted-foreground">
                  Comece em <b>Hardware</b> (CPU e módulos de E/S), depois cadastre as{" "}
                  <b>Variáveis</b> e escreva a lógica nos <b>Blocos</b>.
                </p>
              )}
              <IssueList issues={issues} max={50} />
            </div>
          </div>
        )}

        {activeTab === "hardware" && <PlcHardwareTab />}
        {activeTab === "variables" && <PlcVariablesTab />}
        {activeTab === "xref" && <PlcXrefTab />}
        {activeTab === "runtime" && <RuntimePanel />}

        {activeTab === "blocks" && (
          <div
            className="grid grid-cols-1 lg:grid-cols-[260px_1fr] gap-4 lg:h-full"
            data-testid="plc-blocks"
          >
            {/* Lista de blocos */}
            <div className="rounded-md border border-border glass p-3 overflow-auto">
              <div className="flex items-center justify-between mb-2">
                <span className="text-[10px] font-mono font-bold uppercase text-muted-foreground">
                  Blocos
                </span>
                <button
                  type="button"
                  data-testid="plc-new-block"
                  onClick={() => setNewBlock({ type: "FC", name: "", language: "ladder" })}
                  className="min-h-8 px-2 flex items-center gap-1 rounded text-[11px] text-primary hover:bg-primary/10 cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5" /> Novo
                </button>
              </div>
              {newBlock && (
                <form
                  className="mb-2 space-y-2 rounded border border-primary/30 bg-primary/5 p-2"
                  data-testid="plc-new-block-form"
                  onSubmit={(e) => {
                    e.preventDefault();
                    createBlock();
                  }}
                >
                  <select
                    aria-label="Tipo de bloco"
                    value={newBlock.type}
                    onChange={(e) =>
                      setNewBlock({ ...newBlock, type: e.target.value as PlcProgramBlock["type"] })
                    }
                    className="w-full h-8 px-1 rounded border border-border bg-input text-[11px] outline-none"
                  >
                    {(["OB", "FC", "FB", "DB"] as const).map((t) => (
                      <option key={t} value={t}>
                        {BLOCK_TYPE_LABEL[t]}
                      </option>
                    ))}
                  </select>
                  <input
                    autoFocus
                    aria-label="Nome do bloco"
                    placeholder="Nome (ex.: Bombas)"
                    value={newBlock.name}
                    maxLength={64}
                    onChange={(e) => setNewBlock({ ...newBlock, name: e.target.value })}
                    className="w-full h-8 px-2 rounded border border-border bg-input text-[12px] font-mono outline-none focus:border-primary"
                  />
                  {newBlock.type !== "DB" && (
                    <select
                      aria-label="Linguagem"
                      value={newBlock.language}
                      onChange={(e) =>
                        setNewBlock({ ...newBlock, language: e.target.value as ProgramLang })
                      }
                      className="w-full h-8 px-1 rounded border border-border bg-input text-[11px] outline-none"
                    >
                      <option value="ladder">Ladder (LAD)</option>
                      <option value="fbd">Blocos de função (FBD)</option>
                      <option value="st">Texto estruturado (ST)</option>
                    </select>
                  )}
                  <div className="text-[10px] text-muted-foreground">
                    Número: {newBlock.type}
                    {nextBlockNumber(project.programBlocks, newBlock.type)}
                  </div>
                  {newBlockError && newBlock.name && (
                    <div className="text-[11px] text-destructive">{newBlockError}</div>
                  )}
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => setNewBlock(null)}
                      className="min-h-8 flex-1 rounded border border-border text-[11px] hover:bg-accent"
                    >
                      Cancelar
                    </button>
                    <button
                      type="submit"
                      disabled={newBlockError !== null}
                      className="min-h-8 flex-1 rounded border border-primary/40 bg-primary/15 text-primary text-[11px] hover:bg-primary/25 disabled:opacity-40"
                    >
                      Criar
                    </button>
                  </div>
                </form>
              )}
              <div className="space-y-0.5">
                {project.programBlocks.length === 0 && (
                  <p className="py-4 text-center text-[11px] text-muted-foreground">
                    Nenhum bloco. Crie o OB1 (ciclo principal).
                  </p>
                )}
                {project.programBlocks.map((b) => (
                  <div
                    key={b.id}
                    data-testid="plc-block-row"
                    className={`flex items-center gap-1 rounded transition-colors ${
                      activeBlockId === b.id
                        ? "bg-primary/15 text-primary"
                        : "hover:bg-accent/20 text-foreground"
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setActiveBlock(b.id);
                        select({ kind: "block", id: b.id });
                        setStCode(b.code);
                      }}
                      className="min-h-8 flex min-w-0 flex-1 items-center gap-2 px-2 py-1 text-left text-[11px] font-mono cursor-pointer"
                    >
                      <span className={`px-1 rounded text-[9px] font-bold ${badgeClass(b.type)}`}>
                        {b.type}
                        {b.number}
                      </span>
                      <span className="flex-1 truncate">{b.name}</span>
                      <span className="text-muted-foreground">{LANG_LABELS[b.language]}</span>
                    </button>
                    <button
                      type="button"
                      aria-label={`Excluir bloco ${b.name}`}
                      onClick={() => deleteBlock(b)}
                      className="h-8 w-8 shrink-0 inline-flex items-center justify-center rounded text-muted-foreground hover:text-destructive hover:bg-destructive/10"
                    >
                      <Trash className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            </div>

            {/* Editor do bloco */}
            <div className="rounded-md border border-border glass flex flex-col overflow-hidden min-h-[360px]">
              {activeBlock ? (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-b border-border">
                    <div className="flex min-w-0 items-center gap-2 text-[11px] font-mono">
                      <CodeBlock className="h-3.5 w-3.5 shrink-0 text-primary" />
                      <span className="truncate text-foreground font-bold">{activeBlock.name}</span>
                      <span
                        className={`px-1.5 py-0.5 rounded text-[9px] font-bold ${badgeClass(activeBlock.type)}`}
                      >
                        {activeBlock.type}
                        {activeBlock.number}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <select
                        aria-label="Linguagem do bloco"
                        value={activeBlock.language}
                        onChange={(e) => {
                          const next = e.target.value as ProgramLang;
                          if (next === activeBlock.language) return;
                          const hasGraphic = activeBlock.language === "ladder" && rungCount > 0;
                          if (
                            hasGraphic &&
                            !window.confirm(
                              "Trocar a linguagem não converte o Ladder. As redes ficam guardadas, mas o bloco passa a usar a nova linguagem. Continuar?",
                            )
                          ) {
                            return;
                          }
                          recordUndo();
                          updateBlock(activeBlock.id, { language: next });
                        }}
                        className="h-8 px-2 rounded border border-border bg-input text-[11px] font-mono outline-none focus:border-primary cursor-pointer"
                      >
                        <option value="ladder">Ladder</option>
                        <option value="fbd">FBD</option>
                        <option value="st">ST</option>
                      </select>
                      {activeBlock.language !== "st" && (
                        <button
                          type="button"
                          onClick={openInCanvas}
                          title={`Abrir no editor ${LANG_LABELS[activeBlock.language]}`}
                          className="flex items-center gap-1 h-8 px-2 rounded border border-border bg-card/60 text-[11px] font-mono hover:bg-accent cursor-pointer text-muted-foreground hover:text-foreground"
                        >
                          <ArrowSquareOut className="h-3.5 w-3.5" /> Abrir no editor
                        </button>
                      )}
                      {activeBlock.language !== "st" && (
                        <button
                          type="button"
                          onClick={handleCompile}
                          title="Gerar Structured Text a partir do bloco"
                          className="flex items-center gap-1 h-8 px-2 rounded border border-primary/30 bg-primary/10 text-[11px] font-mono hover:bg-primary/20 cursor-pointer text-primary"
                        >
                          <Play className="h-3.5 w-3.5" /> Gerar ST
                        </button>
                      )}
                      <button
                        type="button"
                        aria-label="Fechar bloco"
                        onClick={() => setActiveBlock(null)}
                        className="h-8 w-8 inline-flex items-center justify-center rounded text-muted-foreground hover:bg-accent"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                  <div className="flex-1 min-h-[300px]">
                    {activeBlock.language === "st" ? (
                      <Editor
                        height="100%"
                        language="pascal"
                        theme="vs-dark"
                        value={stCode}
                        onChange={handleStChange}
                        options={{
                          minimap: { enabled: false },
                          fontSize: 12,
                          fontFamily: "JetBrains Mono, monospace",
                          lineNumbers: "on",
                          scrollBeyondLastLine: false,
                          wordWrap: "on",
                          automaticLayout: true,
                        }}
                      />
                    ) : (
                      <div className="flex h-full flex-col gap-3 p-4 text-[11px] font-mono text-muted-foreground">
                        <div className="flex items-center gap-2">
                          <GridFour className="h-5 w-5 opacity-50" />
                          <span>
                            {activeBlock.language === "ladder"
                              ? `Bloco Ladder · ${rungCount} rede(s) gravada(s). Edite no editor Ladder.`
                              : "Bloco FBD · editado como página do FB Electric Studio."}
                          </span>
                        </div>
                        {activeBlock.code.trim() ? (
                          <>
                            <div className="text-[10px] uppercase tracking-wider">
                              ST gerado (somente leitura)
                            </div>
                            <pre className="flex-1 overflow-auto whitespace-pre-wrap rounded border border-border bg-card/40 p-2 text-foreground/90">
                              {activeBlock.code}
                            </pre>
                          </>
                        ) : (
                          <p>Nenhum ST gerado ainda. Use “Gerar ST” depois de escrever a lógica.</p>
                        )}
                      </div>
                    )}
                  </div>
                </>
              ) : (
                <div className="flex items-center justify-center h-full min-h-[300px] text-muted-foreground text-[11px] font-mono">
                  <div className="text-center space-y-2">
                    <CodeBlock className="h-8 w-8 mx-auto opacity-30" />
                    <p>Selecione um bloco de programa para editar</p>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function StatCard({
  icon: Icon,
  label,
  value,
  sub,
}: {
  icon: Icon;
  label: string;
  value: string;
  sub: React.ReactNode;
}) {
  return (
    <div className="rounded-md border border-border glass p-4 min-w-0">
      <div className="flex items-center gap-2 text-[10px] uppercase tracking-wider text-muted-foreground font-mono">
        <Icon className="h-3.5 w-3.5" /> {label}
      </div>
      <div className="mt-1 text-lg font-mono text-primary text-glow truncate">{value}</div>
      <div className="text-[10px] text-muted-foreground mt-0.5">{sub}</div>
    </div>
  );
}
