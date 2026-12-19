/**
 * Unified FB Electric Studio IDE Shell — Clean-Room Compact PLC Engineering Environment.
 * Operates exclusively over the single canonical CompactProgramModel in UnifiedProjectStore.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Circuitry,
  Cpu,
  Cube,
  FileText,
  PlayCircle,
  ShareNetwork,
  WarningCircle,
  ShieldCheck,
  Lightning,
  FileCode,
} from "@phosphor-icons/react";
import { toast } from "sonner";
import { useDiagramStore } from "@/lib/diagram/store";
import {
  UF_PAGE_ID,
  syncMotorLogicFromUnifilar,
} from "@/lib/compact-studio/integration/unifilar-motor-program";
import { Button } from "@/components/ui/button";
import { PRODUCT_NAME } from "@/lib/compact-studio/branding";
import { useCompactStudioFeatureFlags } from "@/lib/compact-studio/feature-flags";
import { createEmptyCompactProgramModel } from "@/lib/compact-studio/domain/migrations";
import { validateCompactProgram } from "@/lib/compact-studio/domain/validation";
import type {
  CompactDiagnostic,
  CompactNotation,
  CompactProgramModel,
} from "@/lib/compact-studio/domain/types";
import {
  alignCompactNodes,
  copySelectionToClipboard,
  createCompactBlockNode,
  createEmptyCompactHistory,
  pasteClipboardIntoPage,
  pushCompactHistory,
  redoCompactHistory,
  undoCompactHistory,
  type CompactClipboardPayload,
} from "@/lib/compact-studio/editor";
import { evaluateRackEngineering } from "@/lib/compact-studio/hardware";
import { detectUdfCycles } from "@/lib/compact-studio/udf";
import { publishCompactFrameToRuntimeStore } from "@/lib/compact-studio/integration";
import { CompactRuntimeClient, type CompactRuntimeFrame } from "@/lib/compact-studio/runtime";
import {
  replayCompactSession,
  type CompactInputEvent,
  type CompactRecordedSession,
} from "@/lib/compact-studio/sim";
import { VirtualNetworkCoordinator } from "@/lib/compact-studio/network";
import { IS_PHYSICAL_CONTROL_ALLOWED } from "@/lib/studio/canonical/types";
import { useUnifiedProjectStore } from "@/lib/model/unified-store";
import { CompactFbdCanvas } from "./compact-fbd-canvas";
import { CompactLadCanvas } from "./compact-lad-canvas";
import { HardwareConfigurator } from "./hardware-configurator";
import { UdfLibraryPanel } from "./udf-library-panel";
import { DocumentationPanel } from "./documentation-panel";
import { CompactSimulatorPanel } from "./compact-simulator-panel";
import { useI18n } from "@/lib/i18n";
import { useStudioNavigation } from "@/lib/compact-studio/integration/plc-block-pages";
import { StructuredTextPanel } from "./structured-text-panel";
import { nextUniqueInstanceName } from "@/lib/compact-studio/editor/library";
import {
  addConnection,
  addPage,
  defaultStudioProgram,
  deleteConnections,
  deletePage,
  findFreeBlockPosition,
} from "@/lib/compact-studio/editor/fbd-editing";
import { forceKey } from "./fbd-properties-panel";

type StudioSubTab = "logic" | "st" | "hardware" | "udfs" | "docs" | "simulator" | "network";

export interface CompactStudioWorkspaceProps {
  readonly projectId?: string;
}

/** Falhas do worker de execução (encerrado, ocupado, timeout) não podem vazar como erro não tratado. */
function reportRuntimeError(err: unknown): void {
  console.warn("[FB Electric Studio] operação do runtime falhou:", err);
}

export function CompactStudioWorkspace({ projectId: _projectId }: CompactStudioWorkspaceProps) {
  const { t } = useI18n();
  const flags = useCompactStudioFeatureFlags();
  const storedCompact = useUnifiedProjectStore((s) => s.doc.compactStudio);
  const setCompactStudioProgram = useUnifiedProjectStore((s) => s.setCompactStudioProgram);

  const model = useMemo<CompactProgramModel>(() => {
    if (storedCompact) return storedCompact;
    return defaultStudioProgram();
  }, [storedCompact]);

  const [activeTab, setActiveTab] = useState<StudioSubTab>("logic");
  const [activePageId, setActivePageId] = useState<string>(() => model.pages[0]?.id ?? "page-1");
  const [selectedNodeIds, setSelectedNodeIds] = useState<string[]>([]);
  const [history, setHistory] = useState(createEmptyCompactHistory);
  const [clipboard, setClipboard] = useState<CompactClipboardPayload | null>(null);
  const [baselineModel, setBaselineModel] = useState<CompactProgramModel>(() => model);

  // Simulation state (ephemeral, decoupled from UnifiedProjectDoc)
  const runtimeClientRef = useRef<CompactRuntimeClient | null>(null);
  const [simRunning, setSimRunning] = useState(false);
  const [liveFrame, setLiveFrame] = useState<CompactRuntimeFrame | null>(null);
  const [historyFrames, setHistoryFrames] = useState<CompactRuntimeFrame[]>([]);
  const [forcedNodes, setForcedNodes] = useState<Record<string, boolean | number>>({});
  const [recording, setRecording] = useState(false);
  const recordedEventsRef = useRef<CompactInputEvent[]>([]);
  const [lastSession, setLastSession] = useState<CompactRecordedSession | null>(null);
  const [networkTickOutput, setNetworkTickOutput] = useState<string>(
    "Rede Virtual pronta (até 8 nós).",
  );

  // Pedido de abertura vindo de fora (ex.: bloco FBD do editor de CLP).
  const requestedPageId = useStudioNavigation((s) => s.requestedPageId);
  useEffect(() => {
    if (!requestedPageId || !model.pages.some((p) => p.id === requestedPageId)) return;
    setActivePageId(requestedPageId);
    setActiveTab("logic");
    useStudioNavigation.getState().consumeRequest();
  }, [requestedPageId, model.pages]);

  const validPageId = useMemo(
    () =>
      model.pages.some((p) => p.id === activePageId)
        ? activePageId
        : (model.pages[0]?.id ?? "page-1"),
    [model.pages, activePageId],
  );

  const commitModel = useCallback(
    (next: CompactProgramModel, label: string, kind: "move" | "structural" = "structural") => {
      setHistory((prev) =>
        pushCompactHistory(prev, {
          label,
          kind,
          notation: next.preferredNotation,
          before: model,
          after: next,
          timestamp: Date.now(),
        }),
      );
      setCompactStudioProgram(next);
    },
    [model, setCompactStudioProgram],
  );

  // Aggregate unified diagnostics (Domain + Hardware + UDF cycles)
  const diagnostics = useMemo<readonly CompactDiagnostic[]>(() => {
    const domainRep = validateCompactProgram(model);
    const rackRep = evaluateRackEngineering(model);
    const udfDiags = detectUdfCycles(model.udfs);
    return [...domainRep.diagnostics, ...rackRep.diagnostics, ...udfDiags];
  }, [model]);

  // Reload runtime client whenever program structure changes
  useEffect(() => {
    if (!runtimeClientRef.current) {
      runtimeClientRef.current = new CompactRuntimeClient();
    }
    let cancelled = false;
    void runtimeClientRef.current
      .load(model)
      .then(() => {
        if (!cancelled) {
          return runtimeClientRef.current?.step(model.cycleTimeMs);
        }
        return undefined;
      })
      .then((frame) => {
        if (!cancelled && frame) {
          setLiveFrame(frame);
        }
      })
      .catch((err: unknown) => {
        // Worker encerrado (desmontagem) ou recarga sobreposta por edição rápida:
        // a próxima mudança do modelo recarrega. Antes a rejeição vazava como
        // erro não tratado na página.
        if (!cancelled) console.warn("[FB Electric Studio] recarga do runtime falhou:", err);
      });
    return () => {
      cancelled = true;
    };
  }, [model]);

  // Dispose worker cleanly on unmount
  useEffect(() => {
    return () => {
      runtimeClientRef.current?.dispose();
      runtimeClientRef.current = null;
    };
  }, []);

  // Deterministic scan loop when running
  useEffect(() => {
    if (!simRunning) return;
    const interval = setInterval(
      () => {
        const client = runtimeClientRef.current;
        if (!client) return;
        void client
          .step(model.cycleTimeMs)
          .then((frame) => {
            if (!frame) return;
            setLiveFrame(frame);
            setHistoryFrames((prev) => [...prev.slice(-119), frame]);
            publishCompactFrameToRuntimeStore(model, frame);
          })
          .catch((err: unknown) => {
            // Um scan perdido não derruba a simulação; o próximo ciclo tenta de novo.
            console.warn("[FB Electric Studio] scan do runtime falhou:", err);
          });
      },
      Math.max(20, model.cycleTimeMs),
    );
    return () => clearInterval(interval);
  }, [simRunning, model]);

  const handleNotationChange = (notation: CompactNotation) => {
    if (model.preferredNotation === notation) return;
    commitModel({ ...model, preferredNotation: notation }, `Alternar notação para ${notation}`);
  };

  const handleAddBlock = (blockType: string, position?: { x: number; y: number }) => {
    const count = model.nodes.filter((n) => n.blockType === blockType).length + 1;
    const prefix =
      blockType === "INPUT_DI"
        ? "I"
        : blockType === "OUTPUT_QO"
          ? "Q"
          : blockType === "INPUT_AI"
            ? "AI"
            : blockType === "OUTPUT_AO"
              ? "AQ"
              : blockType.replace(/[^A-Za-z0-9]/g, "").slice(0, 12) || "B";
    const instanceName = nextUniqueInstanceName(model, prefix, count);
    const pageBlockCount = model.nodes.filter((n) => n.pageId === validPageId).length;
    const id = `n_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
    const node = createCompactBlockNode({
      id,
      pageId: validPageId,
      blockType,
      instanceName,
    });
    commitModel(
      {
        ...model,
        nodes: [...model.nodes, node],
        layout: {
          ...model.layout,
          fbd: {
            ...model.layout.fbd,
            // Posição pela quantidade de blocos NA PÁGINA (antes era por tipo:
            // blocos de tipos diferentes caíam um em cima do outro).
            [id]: {
              ...findFreeBlockPosition(model, validPageId, {
                x: position?.x ?? 80 + (pageBlockCount % 5) * 190,
                y: position?.y ?? 80 + Math.floor(pageBlockCount / 5) * 130,
              }),
              width: 176,
              height: 108,
            },
          },
        },
      },
      `Inserir bloco ${blockType}`,
    );
  };

  const handleMoveNodes = (positions: Record<string, { x: number; y: number }>) => {
    const fbd = { ...model.layout.fbd };
    for (const [id, pos] of Object.entries(positions)) {
      fbd[id] = { ...(fbd[id] ?? { x: 0, y: 0 }), x: pos.x, y: pos.y };
    }
    commitModel({ ...model, layout: { ...model.layout, fbd } }, "Mover blocos", "move");
  };

  const handleConnectPorts = (conn: {
    fromNodeId: string;
    fromPortId: string;
    toNodeId: string;
    toPortId: string;
  }) => {
    const id = `c_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
    const r = addConnection(model, conn, id);
    if (!r.ok) {
      toast.error("Ligação recusada", { description: r.error });
      return;
    }
    commitModel(r.model, "Conectar portas");
  };

  const handleDeleteSelection = (nodeIds: readonly string[], edgeIds: readonly string[]) => {
    if (nodeIds.length === 0 && edgeIds.length === 0) return;
    const delSet = new Set(nodeIds);
    const withoutEdges = deleteConnections(model, edgeIds);
    const fbd = { ...withoutEdges.layout.fbd };
    for (const id of delSet) delete fbd[id];
    commitModel(
      {
        ...withoutEdges,
        nodes: withoutEdges.nodes.filter((n) => !delSet.has(n.id)),
        connections: withoutEdges.connections.filter(
          (c) => !delSet.has(c.fromNodeId) && !delSet.has(c.toNodeId),
        ),
        layout: { ...withoutEdges.layout, fbd },
      },
      nodeIds.length > 0
        ? `Excluir ${nodeIds.length} bloco(s)`
        : `Excluir ${edgeIds.length} ligação(ões)`,
    );
    setSelectedNodeIds([]);
  };

  /** Forçamento SÓ na simulação (runtime local); nada sai para equipamento real. */
  const handleForceOutput = (nodeId: string, portName: string, value: boolean | null) => {
    const key = forceKey(nodeId, portName);
    if (value === null) {
      setForcedNodes((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
      void runtimeClientRef.current?.unforce(nodeId, portName).catch(reportRuntimeError);
    } else {
      setForcedNodes((prev) => ({ ...prev, [key]: value }));
      void runtimeClientRef.current?.force(nodeId, portName, value).catch(reportRuntimeError);
    }
  };

  const handleSyncFromUnifilar = () => {
    const doc = useDiagramStore.getState().doc;
    const result = syncMotorLogicFromUnifilar(model, doc);
    if (result.motorsGenerated === 0) {
      toast.info("Nenhum motor no unifilar", {
        description: "Desenhe motores no Unifilar (Q → K → F → M) e gere novamente.",
      });
      return;
    }
    commitModel(result.model, `Gerar comando de ${result.motorsGenerated} motor(es) do unifilar`);
    setActivePageId(UF_PAGE_ID);
    setActiveTab("logic");
    if (result.warnings.length > 0) {
      toast.warning(
        `${result.motorsGenerated} motor(es) gerado(s) com ${result.warnings.length} aviso(s)`,
        {
          description: result.warnings.slice(0, 4).join(" · "),
        },
      );
    } else {
      toast.success(`Comando de ${result.motorsGenerated} motor(es) gerado a partir do unifilar`, {
        description:
          "Página “Motores (unifilar)”: partida/parada com selo, térmico e emergência NF.",
      });
    }
  };

  const handleRunVirtualNetworkTest = () => {
    const bus = new VirtualNetworkCoordinator([
      { stationId: "st1", name: "Painel Local", ipAddress: "10.0.0.10", model },
      {
        stationId: "st2",
        name: "Painel Remoto",
        ipAddress: "10.0.0.11",
        model: createEmptyCompactProgramModel({ id: "remote_st2", name: "Remoto 2" }),
      },
    ]);
    const res = bus.stepAll(model.cycleTimeMs);
    setNetworkTickOutput(
      `Teste de barramento: ciclo ${res.cycleCount} OK entre este programa e uma estação de teste vazia (NI/NQ/NAI/NAQ).`,
    );
  };

  return (
    <div
      className="flex flex-col h-full w-full min-h-0 bg-background text-foreground overflow-hidden"
      data-testid="compact-studio-workspace"
    >
      {/* Top IDE Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 border-b border-border bg-card">
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-xs font-bold tracking-tight text-primary whitespace-nowrap">
            {PRODUCT_NAME}
          </span>
          <span className="hidden sm:inline text-[11px] font-mono text-muted-foreground">
            {model.hardware.basePartCode}
          </span>
          <Button
            size="sm"
            variant="outline"
            onClick={handleSyncFromUnifilar}
            className="h-7 text-xs gap-1.5"
            title="Gera/atualiza a página “Motores (unifilar)” com o comando de cada motor do diagrama unifilar"
            data-testid="compact-sync-unifilar"
          >
            <Lightning className="h-3.5 w-3.5" />
            {t("editors.syncUnifilar")}
          </Button>
        </div>

        <div
          className="order-last md:order-none w-full md:w-auto flex flex-nowrap md:flex-wrap items-center gap-1 overflow-x-auto scrollbar-none"
          role="tablist"
          aria-label={PRODUCT_NAME}
        >
          {[
            { id: "logic" as const, label: t("editors.tabLogic"), icon: Circuitry },
            { id: "st" as const, label: "ST", icon: FileCode },
            { id: "hardware" as const, label: "Hardware & E/S", icon: Cpu },
            { id: "udfs" as const, label: "UDFs", icon: Cube },
            { id: "docs" as const, label: t("editors.tabDocs"), icon: FileText },
            { id: "simulator" as const, label: "Simulador & Diff", icon: PlayCircle },
            { id: "network" as const, label: "Rede Multi-CLP", icon: ShareNetwork },
          ].map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <Button
                key={tab.id}
                data-tour={`fb-tab-${tab.id}`}
                role="tab"
                aria-selected={active}
                size="sm"
                variant={active ? "default" : "ghost"}
                onClick={() => setActiveTab(tab.id)}
                className="h-8 md:h-7 text-xs gap-1.5 shrink-0 whitespace-nowrap"
              >
                <Icon className="h-3.5 w-3.5" />
                {tab.label}
              </Button>
            );
          })}
        </div>

        {activeTab === "logic" && (
          <div className="flex items-center gap-1 rounded-md border border-border p-0.5 bg-background">
            <Button
              size="sm"
              variant={model.preferredNotation === "FBD" ? "secondary" : "ghost"}
              onClick={() => handleNotationChange("FBD")}
              className="h-6 px-2.5 text-[11px]"
            >
              FBD
            </Button>
            <Button
              size="sm"
              variant={model.preferredNotation === "LAD" ? "secondary" : "ghost"}
              onClick={() => handleNotationChange("LAD")}
              className="h-6 px-2.5 text-[11px]"
            >
              LAD
            </Button>
          </div>
        )}
      </div>

      {/* Main Content Area */}
      <div className="flex-1 min-h-0 overflow-hidden">
        {activeTab === "logic" && model.preferredNotation === "FBD" && (
          <CompactFbdCanvas
            model={model}
            activePageId={validPageId}
            selectedNodeIds={selectedNodeIds}
            liveFrame={liveFrame}
            diagnostics={diagnostics}
            canUndo={history.past.length > 0}
            canRedo={history.future.length > 0}
            simRunning={simRunning}
            forcedNodes={forcedNodes}
            onToggleSim={() => setSimRunning((r) => !r)}
            onForce={handleForceOutput}
            onChangeModel={(next, label) => commitModel(next, label)}
            onSelectPage={(pageId) => {
              setActivePageId(pageId);
              setSelectedNodeIds([]);
            }}
            onAddPage={() => {
              const newId = `page-${Date.now()}`;
              const r = addPage(model, newId);
              if (!r.ok) {
                toast.error(r.error);
                return;
              }
              commitModel(r.model, "Criar página");
              setActivePageId(newId);
            }}
            onDeletePage={(pageId) => {
              const r = deletePage(model, pageId);
              if (!r.ok) {
                toast.error(r.error);
                return;
              }
              commitModel(r.model, "Excluir página");
              setSelectedNodeIds([]);
              setActivePageId(r.model.pages[0]?.id ?? "page-1");
            }}
            onSelectNodes={setSelectedNodeIds}
            onMoveNodes={handleMoveNodes}
            onConnectPorts={handleConnectPorts}
            onDeleteSelection={handleDeleteSelection}
            onCopy={() => setClipboard(copySelectionToClipboard(model, selectedNodeIds, "FBD"))}
            onPaste={() => {
              if (!clipboard) return;
              const res = pasteClipboardIntoPage(
                model,
                clipboard,
                validPageId,
                "FBD",
                `p_${Date.now()}`,
              );
              commitModel(res.model, "Colar blocos");
              setSelectedNodeIds([...res.pastedNodeIds]);
            }}
            onUndo={() => {
              const u = undoCompactHistory(history);
              if (u.model) {
                setHistory(u.next);
                setCompactStudioProgram(u.model);
              }
            }}
            onRedo={() => {
              const r = redoCompactHistory(history);
              if (r.model) {
                setHistory(r.next);
                setCompactStudioProgram(r.model);
              }
            }}
            onAlign={(mode) => {
              if (selectedNodeIds.length === 0) return;
              commitModel(
                alignCompactNodes(model, "FBD", selectedNodeIds, mode),
                `Alinhar (${mode})`,
                "move",
              );
            }}
            onAddBlock={handleAddBlock}
          />
        )}

        {activeTab === "logic" && model.preferredNotation === "LAD" && (
          <CompactLadCanvas
            model={model}
            activePageId={validPageId}
            liveFrame={liveFrame}
            onChangeModel={(next, label) => commitModel(next, label)}
            onSelectNode={(nodeId) => setSelectedNodeIds(nodeId ? [nodeId] : [])}
          />
        )}

        {activeTab === "hardware" && (
          <HardwareConfigurator
            model={model}
            onChangeModel={(next, label) => commitModel(next, label)}
          />
        )}

        {activeTab === "udfs" && (
          <UdfLibraryPanel
            model={model}
            activePageId={validPageId}
            selectedNodeIds={selectedNodeIds}
            onChangeModel={(next, label) => commitModel(next, label)}
          />
        )}

        {activeTab === "st" && <StructuredTextPanel model={model} activePageId={validPageId} />}

        {activeTab === "docs" && (
          <DocumentationPanel
            model={model}
            onChangeModel={(next, label) => commitModel(next, label)}
            onNavigateToNode={(pageId, nodeId) => {
              setActivePageId(pageId);
              setSelectedNodeIds([nodeId]);
              setActiveTab("logic");
            }}
          />
        )}

        {activeTab === "simulator" && (
          <CompactSimulatorPanel
            model={model}
            baselineRevisionModel={baselineModel}
            running={simRunning}
            frame={liveFrame}
            historyFrames={historyFrames}
            forcedNodes={forcedNodes}
            recording={recording}
            onStart={() => setSimRunning(true)}
            onPause={() => setSimRunning(false)}
            onStop={() => {
              setSimRunning(false);
              void runtimeClientRef.current
                ?.reset()
                .then(() => runtimeClientRef.current?.step(model.cycleTimeMs))
                .then((f) => {
                  setLiveFrame(f ?? null);
                  setHistoryFrames([]);
                })
                .catch(reportRuntimeError);
            }}
            onStep={(dtMs) => {
              void runtimeClientRef.current
                ?.step(dtMs ?? model.cycleTimeMs)
                .then((f) => {
                  if (!f) return;
                  setLiveFrame(f);
                  setHistoryFrames((prev) => [...prev.slice(-119), f]);
                  publishCompactFrameToRuntimeStore(model, f);
                })
                .catch(reportRuntimeError);
            }}
            onJumpClockMs={(targetEpoch) => {
              void runtimeClientRef.current
                ?.jumpClock(targetEpoch)
                .then(() => runtimeClientRef.current?.step(0))
                .then((f) => {
                  if (f) setLiveFrame(f);
                })
                .catch(reportRuntimeError);
            }}
            onSetInput={(addr, val) => {
              if (recording) {
                recordedEventsRef.current.push({
                  atElapsedMs: liveFrame?.elapsedMs ?? 0,
                  nameOrAddress: addr,
                  value: val,
                });
              }
              void runtimeClientRef.current
                ?.step(model.cycleTimeMs, { [addr]: val })
                .then((f) => {
                  if (f) {
                    setLiveFrame(f);
                    publishCompactFrameToRuntimeStore(model, f);
                  }
                })
                .catch(reportRuntimeError);
            }}
            onToggleForce={(nodeId, val) => {
              if (val === null) {
                setForcedNodes((prev) => {
                  const next = { ...prev };
                  delete next[nodeId];
                  return next;
                });
                void runtimeClientRef.current?.unforce(nodeId, "OUT").catch(reportRuntimeError);
              } else {
                setForcedNodes((prev) => ({ ...prev, [nodeId]: val }));
                void runtimeClientRef.current?.force(nodeId, "OUT", val).catch(reportRuntimeError);
              }
            }}
            onToggleRecord={() => {
              if (!recording) {
                recordedEventsRef.current = [];
                setRecording(true);
              } else {
                setRecording(false);
                setLastSession({
                  version: 1,
                  baseEpochMs: liveFrame?.clockEpochMs ?? Date.UTC(2026, 10, 12, 8, 0, 0),
                  cycleTimeMs: model.cycleTimeMs,
                  totalDurationMs: Math.max(200, (liveFrame?.elapsedMs ?? 200) + 100),
                  inputEvents: [...recordedEventsRef.current],
                  clockJumps: [],
                });
              }
            }}
            onReplayLastSession={() => {
              if (!lastSession) return;
              const outcome = replayCompactSession(model, lastSession);
              if (outcome.finalFrame) {
                setLiveFrame(outcome.finalFrame);
                setHistoryFrames([...outcome.frames]);
              }
            }}
          />
        )}

        {activeTab === "network" && (
          <div className="p-4 space-y-4 overflow-auto h-full">
            <div className="rounded-lg border border-border bg-card/60 p-4 space-y-2">
              <h2 className="text-sm font-semibold">
                Rede Virtual Multi-CLP (NI / NQ / NAI / NAQ)
              </h2>
              <p className="text-xs text-muted-foreground">
                Simule troca de sinais entre até 8 controladores em ciclo sincronizado.
              </p>
              <div className="flex items-center gap-3">
                <Button size="sm" onClick={handleRunVirtualNetworkTest}>
                  Executar Ciclo em Rede Virtual
                </Button>
                <span className="text-xs font-mono text-emerald-400">{networkTickOutput}</span>
              </div>
            </div>

            <div className="rounded-lg border border-border bg-card/60 p-4 space-y-2">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground flex items-center gap-1.5">
                  <ShieldCheck className="h-4 w-4 text-primary" />
                  Ponte Opcional de Protocolos Abertos (Modbus TCP / OPC-UA / MQTT)
                </h3>
                <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-muted">
                  fieldDeviceComms={flags.isFieldCommsEnabled ? "ON (Somente Leitura)" : "OFF"} ·
                  IS_PHYSICAL_CONTROL_ALLOWED={String(IS_PHYSICAL_CONTROL_ALLOWED)}
                </span>
              </div>
              <p className="text-xs text-muted-foreground">
                A leitura observacional em campo requer habilitação explícita da flag{" "}
                <code>fieldDeviceComms</code> em Configurações → Integrações. Comandos remotos de
                escrita física permanecem incondicionalmente bloqueados no Cloud por arquitetura de
                segurança.
              </p>
              <div className="flex gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setBaselineModel(model)}
                  className="h-7 text-xs"
                >
                  Fixar Revisão Atual como Baseline de Diff
                </Button>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Bottom Diagnostics Dock */}
      <div className="border-t border-border bg-card/80 px-3 py-1.5 flex items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2 min-w-0 overflow-x-auto">
          <WarningCircle
            className={`h-4 w-4 shrink-0 ${diagnostics.some((d) => d.severity === "error") ? "text-destructive" : "text-emerald-400"}`}
          />
          {diagnostics.length === 0 ? (
            <span className="text-emerald-400 font-mono text-[11px]">
              0 erros · Topologia, E/S e Hardware validados.
            </span>
          ) : (
            <div className="flex items-center gap-2 overflow-x-auto">
              {diagnostics.slice(0, 4).map((d) => (
                <button
                  key={d.id}
                  type="button"
                  onClick={() => {
                    if (d.pageId) setActivePageId(d.pageId);
                    if (d.nodeId) {
                      setSelectedNodeIds([d.nodeId]);
                      setActiveTab("logic");
                    }
                  }}
                  className="text-[11px] font-mono px-1.5 py-1.5 md:py-0.5 rounded bg-destructive/10 text-destructive hover:bg-destructive/20 whitespace-nowrap"
                >
                  [{d.code}] {d.message}
                </button>
              ))}
            </div>
          )}
        </div>
        <span className="text-[10px] font-mono text-muted-foreground shrink-0">
          {model.nodes.length} blocos · {model.connections.length} conexões
        </span>
      </div>
    </div>
  );
}
