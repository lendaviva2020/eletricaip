// Canvas WebGL único, parametrizado por sheet. Lê o doc do useDiagramStore,
// sincroniza o scene graph Pixi de forma incremental e despacha comandos
// reversíveis para o store. Toolbar, cabeçalho de engenharia e painel de diagnóstico
// inferior vivem em HTML overlay.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { useServerFn } from "@tanstack/react-start";
import { listBom } from "@/lib/bom.functions";
import { Button } from "@/components/ui/button";
import {
  FileArchive,
  FileText,
  Magnet,
  ArrowsOutSimple,
  ArrowUUpRight,
  ArrowClockwise,
  Trash,
  ArrowUUpLeft,
  FloppyDisk,
  DownloadSimple,
  CheckCircle,
  Warning,
  WarningCircle,
  Gear,
  CaretDown,
  CaretUp,
  List,
  X,
  FileXls,
  Pulse,
  Lightning,
  Play,
  Pause,
  Square,
  ArrowCounterClockwise,
  MagnifyingGlassPlus,
  MagnifyingGlassMinus,
  Octagon,
  Crosshair,
  FrameCorners,
  GitBranch,
  AlignLeft,
  AlignCenterHorizontal,
  AlignRight,
  AlignTop,
  AlignCenterVertical,
  AlignBottom,
  ArrowsOutLineHorizontal,
  ArrowsOutLineVertical,
  Copy,
  MagnifyingGlass,
} from "@phosphor-icons/react";
import {
  buildAlignCommand,
  buildPasteCommand,
  copySelection,
  searchDiagramNodes,
  type AlignMode,
  type DiagramClipboard,
} from "@/lib/diagram/editing-tools";
import { computeCircuitEnergization } from "@/lib/diagram/electrical-simulation";
import { evaluateNormativeEngineeringCompliance } from "@/lib/diagram/connection";
import { useSafetyStore } from "@/lib/simulation/safety-core";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DiagramStage,
  type StageRendererMode,
  type EdgeDraftCommit,
  type MoveDelta,
} from "@/lib/diagram/render/stage";
import { cmd } from "@/lib/diagram/commands";
import { useNetworkOverlay } from "@/lib/diagram/network-overlay-store";
import { analyzeNetwork } from "@/lib/diagram/connection/network-calculation";
import { analyzeProtectionCoordination } from "@/lib/diagram/connection/protection-coordination";
import { buildNetworkBadges } from "@/lib/diagram/render/network-overlay";
import { analyzeArcFlash } from "@/lib/diagram/connection/arc-flash";
import { useDiagramStore, snapToGrid } from "@/lib/diagram/store";
import { useEditorStore } from "@/lib/editor/store";
import { useI18n } from "@/lib/i18n";
import { DrawingPageBar, OPEN_TITLE_BLOCK_EVENT } from "@/components/editor/drawing-page-bar";
import {
  DEFAULT_PAGE_ID,
  docForPage,
  drawingSetupOf,
  frameForPage,
  listPages,
  nodesOutsideFrame,
  pageIdOf,
  pageReferences,
  titleBlockCells,
} from "@/lib/diagram/pages";
import { exportDiagramDxf } from "@/lib/diagram/export-dxf";
import { exportDiagramSvg } from "@/lib/diagram/export-svg";
import { DiagramCompatView } from "./diagram-compat-view";
import {
  buildMultifilarCommands,
  buildUnifilarFromMultifilarCommands,
  detectMultifilarPhaseMismatches,
  summarizeConductors,
  syncMultifilarCommands,
  calculateVoltageDropNbr5410,
  runDiagramDiagnostics,
  type DiagnosticAlert,
  type VoltageDropResult,
} from "@/lib/diagram/multifilar";
import { useUnifiedProjectStore } from "@/lib/model/unified-store";
import type { SheetKind, NodeKind } from "@/lib/diagram/schema";
import { AiFixButton } from "@/components/diagnostics/ai-fix-button";
import { buildDiagnosticContextFromMultifilar } from "@/lib/diagnostics/ai-repair-context";
import { markAllUnconfirmed } from "@/lib/diagram/unconfirmed-params";
import { assignKitTags, buildStarterKit } from "@/lib/diagram/starter-kits";
import {
  type VoltaiComponentType,
  VOLTAI_COMPONENT_BY_TYPE,
} from "@/lib/palette/component-catalog";

/** Área de transferência do editor (memória da aba; vale entre folhas e unifilar↔multifilar). */
let diagramClipboard: DiagramClipboard | null = null;
let pasteCount = 0;
const PASTE_STEP_PX = 40;

function isVoltaiComponentType(value: string): value is VoltaiComponentType {
  return value in VOLTAI_COMPONENT_BY_TYPE;
}

function voltaiComponentToNodeKind(type: VoltaiComponentType): NodeKind {
  const map: Record<string, NodeKind> = {
    QF: "breaker",
    QS: "disconnector",
    DR: "rcd",
    FU: "fuse",
    KM: "contactor",
    KA: "relay",
    FR: "thermal_relay",
    M: "motor",
    SS: "softstarter",
    VFD: "vfd",
    TR: "transformer",
    PS: "psu",
    G: "ground",
    TCTERRA: "ground",
    UPS: "psu",
    PT: "pt100",
    TT: "pt100",
    LT: "level",
    FT: "thermal_relay",
    ES: "estop",
    ESTOP_RELAY: "estop",
    HL: "lamp",
    HZ: "lamp",
    PLC: "plc",
    HMI: "hmi",
    IHM: "hmi",
    KT: "relay",
    CT: "terminal",
    BC: "capacitor_bank",
    TC: "terminal",
    TP: "terminal",
    MPCB: "breaker",
    MCB_AUX: "breaker",
    CR: "relay",
    PFC: "capacitor_bank",
    KWH: "terminal",
    IED: "terminal",
    SA: "terminal",
    R: "load",
    L: "load",
    SPD: "spd",
    TVSS: "spd",
    B: "terminal",
    SR: "psu",
    PTZ: "terminal",
    FL: "flow",
    PSW: "pressure",
    LS: "level",
    V: "load",
    SIN: "terminal",
  };
  return (map[type] ?? "terminal") as NodeKind;
}

/**
 * Parâmetros iniciais de um símbolo solto da biblioteca: o esquema exige valores
 * nominais, então eles existem — mas ficam MARCADOS como não confirmados até o
 * engenheiro informar os dados de placa/catálogo.
 */
function defaultNodeParams(kind: NodeKind): Record<string, unknown> {
  return markAllUnconfirmed(libraryDefaultParams(kind));
}

function libraryDefaultParams(kind: NodeKind): Record<string, unknown> {
  switch (kind) {
    case "breaker":
      // 3 polos: a biblioteca é de BT industrial 380 V; com 1 polo todo disjuntor
      // posto num circuito trifásico já nascia com erro de fases.
      return { kind, in_A: 63, curve: "C", poles: 3 };
    case "rcd":
      return { kind, in_A: 25, sensitivity_mA: 30, poles: 2 };
    case "spd":
      // Valores de catálogo típicos de DPS classe II 220/380 V — editáveis no painel.
      return { kind, spd_class: "II", uc_V: 275, up_kV: 1.5, in_kA: 20, poles: 4 };
    case "contactor":
      return { kind, in_A: 32, coil_V: 24 };
    case "relay":
      return { kind, coil_V: 24, contacts: 2 };
    case "fuse":
      return { kind, in_A: 63 };
    case "disconnector":
      return { kind, in_A: 63 };
    case "thermal_relay":
      return { kind, in_A: 32, trip_class: "10A" };
    case "capacitor_bank":
      return { kind, kvar: 25, voltage_V: 380 };
    case "generator":
      return { kind, kVA: 150, voltage_V: 380 };
    case "plc":
      return {
        kind,
        cpu: "",
        io_count: 16,
      };
    case "hmi":
      return {
        kind,
        screen_size_in: 10.1,
        protocol: "",
      };
    case "transformer":
      return {
        kind,
        kVA: 100,
        primary_V: 13800,
        secondary_V: 380,
        vector: "Dyn11",
      };
    case "psu":
      return { kind, output_V: 24, output_A: 10 };
    case "vfd":
      return { kind, power_kW: 7.5, voltage_V: 380 };
    case "softstarter":
      return { kind, power_kW: 11 };
    case "busbar":
      return { kind, current_A: 630, voltage_V: 380 };
    case "ccm":
      return { kind, columns: 4, cells: 6 };
    case "motor":
      return {
        kind,
        power_kW: 7.5,
        voltage_V: 380,
        startMethod: "DOL",
      };
    case "load":
      return { kind, power_W: 1000, voltage_V: 220, fp: 0.92 };
    case "lamp":
      return { kind, power_W: 15, voltage_V: 220 };
    case "socket":
      return { kind, current_A: 10, voltage_V: 220 };
    case "pt100":
      return { kind, range_C: [-50, 200] };
    case "pressure":
      return { kind, range_bar: [0, 10] };
    case "flow":
      return { kind, range: [0, 100] };
    case "level":
      return { kind, range_pct: [0, 100] };
    case "encoder":
      return { kind, ppr: 1024 };
    case "estop":
      return { kind, category: "1" };
    case "lightcurtain":
      return { kind, resolution_mm: 14 };
    case "ground":
      return { kind };
    case "neutral":
      return { kind };
    case "terminal":
      return { kind };
    default:
      return { kind: "terminal" };
  }
}

interface Props {
  sheet?: SheetKind;
  projectId?: string | null;
}

/** Console recolhido automaticamente no celular só na primeira abertura da sessão. */
let mobileConsoleAutoCollapsed = false;

export function WebglCanvas({ sheet, projectId }: Props) {
  const { t } = useI18n();
  const listBomFn = useServerFn(listBom);
  const hostRef = useRef<HTMLDivElement>(null);
  // WebGL indisponível ou contexto derrubado pelo navegador → modo de compatibilidade (SVG).
  const [renderFailure, setRenderFailure] = useState<"init" | "contextlost" | null>(null);
  const [stageGeneration, setStageGeneration] = useState(0);
  // Sempre WebGL. Falhou ao criar ou perdeu o contexto → recria em WebGL
  // "leve" (sem antialias, 1x, baixo consumo), que cabe em aparelhos fracos.
  // Perda de contexto no modo leve também recria (até 3 vezes); o aviso de
  // navegador sem WebGL só aparece se nem o modo leve conseguir iniciar.
  const rendererModeRef = useRef<StageRendererMode>("full");
  const liteRetriesRef = useRef(0);
  const retryWebGl = useCallback((reason: "init" | "contextlost") => {
    if (rendererModeRef.current === "full") {
      rendererModeRef.current = "lite";
      setStageGeneration((g) => g + 1);
      return;
    }
    if (reason === "contextlost" && liteRetriesRef.current < 3) {
      liteRetriesRef.current++;
      setStageGeneration((g) => g + 1);
      return;
    }
    setRenderFailure(reason);
  }, []);
  const stageRef = useRef<DiagramStage | null>(null);

  const activeSheet = useDiagramStore((s) => s.activeSheet);
  const setActiveSheet = useDiagramStore((s) => s.setActiveSheet);
  const effectiveSheet = sheet ?? activeSheet;
  const doc = useDiagramStore((s) => s.doc);
  const requestedPageId = useDiagramStore((s) => s.activePageBySheet[effectiveSheet]);
  // Folhas de desenho: o canvas mostra UMA folha; a topologia elétrica continua única.
  const pages = useMemo(() => listPages(doc, effectiveSheet), [doc, effectiveSheet]);
  const currentPageId = pages.find((p) => p.id === requestedPageId)?.id ?? pages[0]?.id ?? "p1";
  const viewDoc = useMemo(
    () => docForPage(doc, effectiveSheet, currentPageId),
    [doc, effectiveSheet, currentPageId],
  );
  const currentPageRef = useRef(currentPageId);
  currentPageRef.current = currentPageId;
  /** Equipamento novo entra na folha ativa (folha 1 = sem `page`, como os projetos antigos). */
  const onCurrentPage = useCallback(
    <T extends { page?: string }>(node: T): T =>
      currentPageRef.current === DEFAULT_PAGE_ID ? node : { ...node, page: currentPageRef.current },
    [],
  );
  /** Recorte da folha ativa para o renderizador (lido por refs dentro de callbacks). */
  const pageViewOf = useCallback(
    (d: typeof doc) => docForPage(d, effectiveSheetRef.current, currentPageRef.current),
    [],
  );
  const selectedNodeIds = useDiagramStore((s) => s.selectedNodeIds);
  const selectedEdgeIds = useDiagramStore((s) => s.selectedEdgeIds);
  const setSelection = useDiagramStore((s) => s.setSelection);
  const dispatch = useDiagramStore((s) => s.dispatch);
  const setActivePage = useDiagramStore((s) => s.setActivePage);
  const moveSelectedTo = useDiagramStore((s) => s.moveSelectedTo);
  const undo = useDiagramStore((s) => s.undo);
  const redo = useDiagramStore((s) => s.redo);
  const deleteSelected = useDiagramStore((s) => s.deleteSelected);
  const rotateNode = useDiagramStore((s) => s.rotateNode);
  const snapEnabled = useDiagramStore((s) => s.snapEnabled);
  const toggleSnap = useDiagramStore((s) => s.toggleSnap);
  const contextMenu = useDiagramStore((s) => s.contextMenu);
  const openContextMenu = useDiagramStore((s) => s.openContextMenu);
  const closeContextMenu = useDiagramStore((s) => s.closeContextMenu);

  const simulationStatus = useEditorStore((s) => s.simulationStatus);
  const setSimulationStatus = useEditorStore((s) => s.setSimulationStatus);
  const simulationCycle = useEditorStore((s) => s.simulationCycle);
  const deviceStates = useEditorStore((s) => s.deviceStates);
  const toggleDeviceState = useEditorStore((s) => s.toggleDeviceState);

  // Celular: o console inferior ocupava ~metade da tela e espremia o canvas.
  // Recolhe UMA vez por sessão; se o usuário abrir, a escolha dele vale.
  useEffect(() => {
    if (mobileConsoleAutoCollapsed || typeof window === "undefined") return;
    mobileConsoleAutoCollapsed = true;
    if (window.matchMedia("(max-width: 767px)").matches) {
      useEditorStore.getState().setConsoleOpen(false);
    }
  }, []);
  const resetSimulationState = useEditorStore((s) => s.resetSimulationState);
  const emergencyLatched = useSafetyStore((s) => s.emergencyLatched);
  const triggerEmergency = useSafetyStore((s) => s.triggerEmergency);
  const rearmEmergency = useSafetyStore((s) => s.rearmEmergency);
  const canStartSimulation = useSafetyStore((s) => s.canStartSimulation);

  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const [zoomPercent, setZoomPercent] = useState(100);
  const [autoZoom, setAutoZoom] = useState(true);
  const lastFittedDocIdRef = useRef<string | null>(null);
  const hadSheetNodesRef = useRef<boolean>(false);

  // Cálculos, Simulação, Conformidade Normativa e Diagnósticos em tempo real
  const diagnostics = useMemo(() => runDiagramDiagnostics(doc), [doc]);
  const complianceReport = useMemo(() => evaluateNormativeEngineeringCompliance(doc), [doc]);
  const voltageDrops = useMemo(() => calculateVoltageDropNbr5410(doc), [doc]);
  const energization = useMemo(
    () => computeCircuitEnergization(doc, simulationStatus, deviceStates),
    [doc, simulationStatus, deviceStates],
  );

  // Loop de simulação ativa (incrementa ciclo)
  useEffect(() => {
    if (simulationStatus !== "running") return;
    const timer = setInterval(() => {
      useEditorStore.getState().incrementSimulationCycle();
    }, 100);
    return () => clearInterval(timer);
  }, [simulationStatus]);

  const bomItems = useMemo(() => {
    const counts: Record<
      string,
      { tag: string; kind: string; desc: string; manufacturer: string; model: string; qty: number }
    > = {};
    for (const n of Object.values(doc.nodes)) {
      if (n.sheet !== effectiveSheet && n.sheet !== "unifilar") continue;
      const tag = (n.params as any).tag || n.label || n.id;
      const kind = n.params.kind;
      const mfg = (n.params as any).manufacturer || "—";
      const mdl = (n.params as any).model || "—";
      const key = `${kind}_${mfg}_${mdl}`;
      if (!counts[key]) {
        counts[key] = {
          tag,
          kind,
          desc: `${kind.toUpperCase()}`,
          manufacturer: mfg,
          model: mdl,
          qty: 1,
        };
      } else {
        counts[key].qty += 1;
        counts[key].tag += `, ${tag}`;
      }
    }
    return Object.values(counts);
  }, [doc.nodes, effectiveSheet]);

  const snapFnRef = useRef((v: number) => v);
  useEffect(() => {
    snapFnRef.current = snapEnabled ? (v: number) => snapToGrid(v) : (v: number) => v;
  }, [snapEnabled]);

  const effectiveSheetRef = useRef<SheetKind>(effectiveSheet);
  useEffect(() => {
    effectiveSheetRef.current = effectiveSheet;
  }, [effectiveSheet]);

  // mount / unmount stage
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let disposed = false;
    const stage = new DiagramStage({ renderer: rendererModeRef.current });
    stageRef.current = stage;
    stage
      .init(host, {
        snap: (v) => snapFnRef.current(v),
        onSelectNode: (id) => setSelection(id ? [id] : [], []),
        onSelectEdge: (id) => setSelection([], id ? [id] : []),
        onSelectMany: (ids) => setSelection(ids, []),
        onToggleDevice: (nodeId) => {
          const currentDoc = useDiagramStore.getState().doc;
          const node = currentDoc.nodes[nodeId];
          if (node?.params?.kind === "estop") {
            useSafetyStore
              .getState()
              .triggerEmergency(
                "canvas_estop",
                `Parada de emergência acionada pelo componente ${node.label || node.id}`,
              );
            toast.error(
              `Parada de emergência atuada por ${node.label || node.id}. Circuito desenergizado.`,
            );
          } else {
            toggleDeviceState(nodeId);
          }
        },
        onMoveNodes: (deltas: MoveDelta[]) => {
          const map: Record<
            string,
            { from: { x: number; y: number }; to: { x: number; y: number } }
          > = {};
          for (const d of deltas) map[d.nodeId] = { from: d.from, to: d.to };
          moveSelectedTo(map);
        },
        onCommitEdge: (e: EdgeDraftCommit) => {
          dispatch(
            cmd.addEdge({
              sheet: effectiveSheetRef.current,
              source: e.source,
              sourcePort: e.sourcePort,
              target: e.target,
              targetPort: e.targetPort,
              kind: e.kind,
            }),
          );
        },
        onUpdateEdgeWaypoints: (edgeId, waypoints) => {
          const curEdge = useDiagramStore.getState().doc.edges[edgeId];
          if (!curEdge) return;
          dispatch(cmd.updateEdgeWaypoints(edgeId, curEdge.waypoints, waypoints));
        },
        onZoomChange: (pct) => {
          setZoomPercent(pct);
        },
        onRenderFailure: (reason) => {
          if (!disposed) retryWebGl(reason);
        },
        onContextMenu: ({ nodeId, edgeId, clientX, clientY }) => {
          const hostRect = host.getBoundingClientRect();
          openContextMenu({
            nodeId: nodeId ?? null,
            edgeId: edgeId ?? null,
            x: clientX - hostRect.left,
            y: clientY - hostRect.top,
          });
        },
      })
      .then(() => {
        if (disposed) return;
        const currentSheet = effectiveSheetRef.current;
        const currentDoc = pageViewOf(useDiagramStore.getState().doc);
        const sheetNodes = Object.values(currentDoc.nodes).filter((n) => n.sheet === currentSheet);
        stage.sync(
          currentDoc,
          currentSheet,
          useDiagramStore.getState().selectedNodeIds,
          useDiagramStore.getState().selectedEdgeIds,
          energization,
        );
        lastFittedDocIdRef.current = currentDoc.id;
        hadSheetNodesRef.current = sheetNodes.length > 0;
        stage.fitView(sheetNodes, { recordHistory: false });
      })
      .catch((err: unknown) => {
        // Antes: rejeição sem tratamento e canvas preto para sempre no celular.
        console.error("[canvas] falha ao iniciar o renderizador:", err);
        if (!disposed) retryWebGl("init");
      });
    return () => {
      disposed = true;
      stage.destroy();
      if (stageRef.current === stage) {
        stageRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stageGeneration]);

  // Sincronização automática ao alternar entre Unifilar e Multifilar (inclusive pelas ModeTabs do topo)
  useEffect(() => {
    if (effectiveSheet === "multifilar") {
      const currentDoc = useDiagramStore.getState().doc;
      const hasUnifilar = Object.values(currentDoc.nodes).some((n) => n.sheet === "unifilar");
      const hasMultifilar = Object.values(currentDoc.nodes).some((n) => n.sheet === "multifilar");
      if (hasUnifilar) {
        const commands = hasMultifilar
          ? syncMultifilarCommands(currentDoc)
          : buildMultifilarCommands(currentDoc);
        if (commands.length > 0) {
          dispatch({ type: "Batch", commands });
        }
      }
    }
    const latestDoc = pageViewOf(useDiagramStore.getState().doc);
    stageRef.current?.sync(
      latestDoc,
      effectiveSheet,
      useDiagramStore.getState().selectedNodeIds,
      useDiagramStore.getState().selectedEdgeIds,
      energization,
    );
    stageRef.current?.fitView(
      Object.values(latestDoc.nodes).filter((n) => n.sheet === effectiveSheet),
      { recordHistory: false },
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [effectiveSheet, currentPageId]);

  // sync em qualquer mudança relevante; auto-fit APENAS na troca/hidratação de documento
  // (nunca durante arraste/edição manual contínua)
  useEffect(() => {
    stageRef.current?.sync(viewDoc, effectiveSheet, selectedNodeIds, selectedEdgeIds, energization);
    const sheetNodes = Object.values(viewDoc.nodes).filter((n) => n.sheet === effectiveSheet);
    const hasNodes = sheetNodes.length > 0;
    const docChanged =
      lastFittedDocIdRef.current !== null && lastFittedDocIdRef.current !== viewDoc.id;
    const hydratedFromEmpty = !hadSheetNodesRef.current && hasNodes;

    if (autoZoom && (docChanged || hydratedFromEmpty)) {
      lastFittedDocIdRef.current = viewDoc.id;
      requestAnimationFrame(() => {
        stageRef.current?.fitView(sheetNodes, { recordHistory: false });
      });
    } else if (lastFittedDocIdRef.current !== viewDoc.id) {
      lastFittedDocIdRef.current = viewDoc.id;
    }
    hadSheetNodesRef.current = hasNodes;
  }, [viewDoc, effectiveSheet, selectedNodeIds, selectedEdgeIds, energization, autoZoom]);

  // Moldura + carimbo da folha e referências cruzadas para as outras folhas.
  const drawingSetup = useMemo(() => drawingSetupOf(doc), [doc]);
  const pageFrame = useMemo(
    () =>
      drawingSetup.showFrame && effectiveSheet !== "ladder"
        ? frameForPage(doc, effectiveSheet, currentPageId, drawingSetup.format)
        : null,
    [doc, effectiveSheet, currentPageId, drawingSetup],
  );
  const crossRefs = useMemo(
    () => pageReferences(doc, effectiveSheet, currentPageId),
    [doc, effectiveSheet, currentPageId],
  );
  const outsideCount = useMemo(
    () => (pageFrame ? nodesOutsideFrame(doc, effectiveSheet, currentPageId, pageFrame).length : 0),
    [doc, effectiveSheet, currentPageId, pageFrame],
  );
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    stage.setDrawingFrame(
      pageFrame,
      pageFrame ? titleBlockCells(doc, effectiveSheet, currentPageId, drawingSetup.titleBlock) : [],
    );
    stage.setPageReferences(crossRefs);
  }, [pageFrame, crossRefs, doc, effectiveSheet, currentPageId, drawingSetup, stageGeneration]);

  // Camada de resultados do cálculo de rede (curto por ponto, Icu, queda total).
  const networkOverlay = useNetworkOverlay((s) => s.visible);
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    if (!networkOverlay || effectiveSheet !== "unifilar") {
      stage.setNetworkBadges(null);
      return;
    }
    // Debounce: o cálculo percorre a rede inteira; não refaz a cada pixel de arraste.
    const handle = window.setTimeout(() => {
      try {
        const network = analyzeNetwork(doc);
        const coordination = analyzeProtectionCoordination(doc);
        const arcFlash = analyzeArcFlash(doc, network);
        // Cálculo sobre a rede inteira; etiquetas só dos equipamentos desta folha.
        stageRef.current?.setNetworkBadges(
          buildNetworkBadges(doc, network, coordination, arcFlash).filter(
            (b) => viewDoc.nodes[b.nodeId] !== undefined,
          ),
        );
      } catch (err) {
        console.error("[canvas] falha no cálculo de rede:", err);
        stageRef.current?.setNetworkBadges(null);
      }
    }, 150);
    return () => window.clearTimeout(handle);
  }, [doc, viewDoc, effectiveSheet, networkOverlay, stageGeneration]);

  // Evento explícito para reenquadramento após IA / Importação em lote
  useEffect(() => {
    const onFitRequest = () => {
      if (!autoZoom) return;
      requestAnimationFrame(() => {
        const curDoc = useDiagramStore.getState().doc;
        const sheetNodes = Object.values(curDoc.nodes).filter((n) => n.sheet === effectiveSheet);
        stageRef.current?.fitView(sheetNodes, { recordHistory: false });
      });
    };
    window.addEventListener("eletricai-fit-view", onFitRequest);
    return () => window.removeEventListener("eletricai-fit-view", onFitRequest);
  }, [autoZoom, effectiveSheet]);

  // ===== copiar/colar/duplicar, alinhar e busca por tag =====
  const [searchOpen, setSearchOpen] = useState(false);
  const copyNodes = useCallback(() => {
    const st = useDiagramStore.getState();
    const clip = copySelection(st.doc, st.selectedNodeIds);
    if (!clip) return;
    diagramClipboard = clip;
    pasteCount = 0;
    toast.success(`${clip.nodes.length} equipamento(s) copiado(s).`);
  }, []);
  const pasteNodes = useCallback(() => {
    if (!diagramClipboard) return;
    pasteCount += 1;
    const d = PASTE_STEP_PX * pasteCount;
    const res = buildPasteCommand(useDiagramStore.getState().doc, diagramClipboard, {
      offset: { x: d, y: d },
      sheet: effectiveSheet,
      page: currentPageRef.current !== DEFAULT_PAGE_ID ? currentPageRef.current : undefined,
    });
    if (!res) return;
    dispatch(res.command);
    setSelection(res.nodeIds, []);
  }, [dispatch, effectiveSheet, setSelection]);
  const duplicateNodes = useCallback(() => {
    const st = useDiagramStore.getState();
    const clip = copySelection(st.doc, st.selectedNodeIds);
    if (!clip) return;
    const res = buildPasteCommand(st.doc, clip, {
      offset: { x: PASTE_STEP_PX, y: PASTE_STEP_PX },
      sheet: effectiveSheet,
      page: currentPageRef.current !== DEFAULT_PAGE_ID ? currentPageRef.current : undefined,
    });
    if (!res) return;
    dispatch(res.command);
    setSelection(res.nodeIds, []);
  }, [dispatch, effectiveSheet, setSelection]);
  const alignNodes = useCallback(
    (mode: AlignMode) => {
      const st = useDiagramStore.getState();
      const command = buildAlignCommand(st.doc, st.selectedNodeIds, mode);
      if (command) dispatch(command);
    },
    [dispatch],
  );
  const focusNode = useCallback(
    (nodeId: string) => {
      const node = useDiagramStore.getState().doc.nodes[nodeId];
      if (!node) return;
      const page = pageIdOf(node);
      if (page !== currentPageRef.current) setActivePage(effectiveSheet, page);
      setSelection([nodeId], []);
      // Enquadra depois que a folha/seleção chegarem ao renderizador.
      window.setTimeout(() => stageRef.current?.fitSelection(), 120);
    },
    [effectiveSheet, setSelection, setActivePage],
  );

  // atalhos
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (document.activeElement?.tagName ?? "").toLowerCase();
      if (
        tag === "input" ||
        tag === "textarea" ||
        (document.activeElement as HTMLElement | null)?.isContentEditable
      ) {
        return;
      }
      const meta = e.metaKey || e.ctrlKey;
      if (meta && e.key.toLowerCase() === "z" && !e.shiftKey) {
        e.preventDefault();
        undo();
        return;
      }
      if (
        (meta && e.key.toLowerCase() === "z" && e.shiftKey) ||
        (meta && e.key.toLowerCase() === "y")
      ) {
        e.preventDefault();
        redo();
        return;
      }
      if ((meta && e.key === "0") || (e.shiftKey && e.key === "1")) {
        e.preventDefault();
        stageRef.current?.fitView();
        return;
      }
      if (e.shiftKey && e.key === "2") {
        e.preventDefault();
        stageRef.current?.fitSelection();
        return;
      }
      if (meta && e.key === "1") {
        e.preventDefault();
        stageRef.current?.resetZoom();
        return;
      }
      if (e.key === "+" || e.key === "=") {
        e.preventDefault();
        stageRef.current?.zoomIn();
        return;
      }
      if (e.key === "-") {
        e.preventDefault();
        stageRef.current?.zoomOut();
        return;
      }
      if (meta && e.key.toLowerCase() === "c" && !e.shiftKey) {
        if (selectedNodeIds.length === 0) return;
        e.preventDefault();
        copyNodes();
        return;
      }
      if (meta && e.key.toLowerCase() === "v" && !e.shiftKey) {
        if (!diagramClipboard) return;
        e.preventDefault();
        pasteNodes();
        return;
      }
      if (meta && e.key.toLowerCase() === "d") {
        if (selectedNodeIds.length === 0) return;
        e.preventDefault();
        duplicateNodes();
        return;
      }
      if (meta && e.key.toLowerCase() === "f") {
        e.preventDefault();
        setSearchOpen(true);
        return;
      }
      if (e.key === "Escape" && searchOpen) {
        setSearchOpen(false);
        return;
      }
      if (e.key === "Delete" || e.key === "Backspace") {
        if (selectedNodeIds.length === 0 && selectedEdgeIds.length === 0) return;
        e.preventDefault();
        deleteSelected();
        return;
      }
      if (e.key.toLowerCase() === "r" && selectedNodeIds.length > 0) {
        e.preventDefault();
        for (const id of selectedNodeIds) rotateNode(id, e.shiftKey ? -90 : 90);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [
    undo,
    redo,
    deleteSelected,
    rotateNode,
    selectedNodeIds,
    selectedEdgeIds,
    copyNodes,
    pasteNodes,
    duplicateNodes,
    searchOpen,
  ]);

  // fechar context menu ao clicar fora
  useEffect(() => {
    if (!contextMenu) return;
    const onDocDown = () => closeContextMenu();
    window.addEventListener("pointerdown", onDocDown);
    return () => window.removeEventListener("pointerdown", onDocDown);
  }, [contextMenu, closeContextMenu]);

  const handleExportDxf = useCallback(() => {
    try {
      const safe = (doc.metadata.title || t("drawingPages.untitledProject"))
        .replace(/[^a-z0-9-_]+/gi, "_")
        .slice(0, 60);
      const counts = exportDiagramDxf(doc, effectiveSheet, `${safe}_${effectiveSheet}.dxf`);
      toast.success(`DXF gerado · ${counts.nodes} símbolos, ${counts.edges} ligações.`);
      setExportMenuOpen(false);
    } catch (err) {
      toast.error((err as Error).message);
    }
  }, [doc, effectiveSheet, t]);

  const handleExportSvg = useCallback(() => {
    try {
      const safe = (doc.metadata.title || t("drawingPages.untitledProject"))
        .replace(/[^a-z0-9-_]+/gi, "_")
        .slice(0, 60);
      const pageNumber = pages.find((p) => p.id === currentPageId)?.number ?? 1;
      exportDiagramSvg(
        doc,
        effectiveSheet,
        `${safe}_${effectiveSheet}_folha${pageNumber}.svg`,
        currentPageId,
      );
      toast.success(`SVG vetorial IEC gerado com sucesso.`);
      setExportMenuOpen(false);
    } catch (err) {
      toast.error((err as Error).message);
    }
  }, [doc, effectiveSheet, t, pages, currentPageId]);

  const handleExportPdf = useCallback(async () => {
    try {
      const { buildProjectPdf } = await import("@/lib/pdf-export");
      const safe = (doc.metadata.title || t("drawingPages.untitledProject"))
        .replace(/[^a-z0-9-_]+/gi, "_")
        .slice(0, 60);
      let bom: Parameters<typeof buildProjectPdf>[0]["bom"] = [];
      let totalBRL = 0;
      if (projectId) {
        const result = await listBomFn({ data: { projectId } });
        bom = result.items;
        totalBRL = result.totalBRL;
      }
      const conductors = summarizeConductors(doc);
      const pdf = buildProjectPdf({
        project: { name: doc.metadata.title || t("drawingPages.untitledProject") },
        bom,
        totalBRL,
        conductors: conductors.rows.length > 0 ? conductors : undefined,
        norm: (doc.metadata.norms ?? []).join(" · ") || "NBR 5410 / IEC 60617",
      });
      pdf.save(`${safe}_memorial.pdf`);
      const condMsg =
        conductors.rows.length > 0
          ? ` · ${conductors.totalCircuits} circuitos / ${conductors.totalConductors} condutores`
          : "";
      toast.success(
        projectId
          ? `PDF gerado · ${bom.length} itens de BOM · R$ ${totalBRL.toFixed(2)}${condMsg}.`
          : `PDF gerado (diagrama ativo — memorial NBR 5410)${condMsg}.`,
      );
      setExportMenuOpen(false);
    } catch (err) {
      toast.error((err as Error).message);
    }
  }, [doc, projectId, listBomFn, t]);

  const handleExportSheetsPdf = useCallback(async () => {
    try {
      const { exportDrawingPagesPdf } = await import("@/lib/diagram/export-pages-pdf");
      const safe = (doc.metadata.title || "projeto").replace(/[^a-z0-9-_]+/gi, "_").slice(0, 60);
      const count = await exportDrawingPagesPdf(doc, `${safe}_folhas.pdf`);
      toast.success(t("drawingPages.pdfDone", { n: count }));
      setExportMenuOpen(false);
    } catch (err) {
      toast.error((err as Error).message);
    }
  }, [doc, t]);

  // Transição de abas Unifilar <-> Multifilar com sincronização bidirecional
  const handleSwitchTab = useCallback(
    (targetSheet: SheetKind) => {
      if (targetSheet === effectiveSheet) return;

      if (targetSheet === "multifilar") {
        const hasUnifilar = Object.values(doc.nodes).some((n) => n.sheet === "unifilar");
        if (!hasUnifilar) {
          toast.info("Diagrama unifilar vazio — adicione componentes antes de migrar.");
        }
        const hasMultifilar = Object.values(doc.nodes).some((n) => n.sheet === "multifilar");
        const commands = hasMultifilar ? syncMultifilarCommands(doc) : buildMultifilarCommands(doc);
        if (commands.length > 0) {
          dispatch({ type: "Batch", commands });
        }
        setActiveSheet("multifilar");
        useEditorStore.getState().setActiveMode("multifilar");
        toast.success(
          hasMultifilar
            ? "Diagrama multifilar sincronizado com o modelo unifilar."
            : "Diagrama multifilar derivado com condutores individuais e terminais.",
        );
      } else {
        // Voltar para unifilar: verifica se precisa derivar alterações do multifilar
        const hasMultifilar = Object.values(doc.nodes).some((n) => n.sheet === "multifilar");
        if (hasMultifilar) {
          const reverseCmds = buildUnifilarFromMultifilarCommands(doc);
          if (reverseCmds.length > 0) {
            dispatch({ type: "Batch", commands: reverseCmds });
          }
        }
        setActiveSheet("unifilar");
        useEditorStore.getState().setActiveMode("unifilar");
        toast.success("Visualizando Diagrama Unifilar.");
      }
    },
    [doc, effectiveSheet, dispatch, setActiveSheet],
  );

  const handleValidate = useCallback(() => {
    useEditorStore.getState().setConsoleTab("diagnosticos");
    useEditorStore.getState().setConsoleOpen(true);
    const errors = diagnostics.filter((d) => d.type === "ERRO");
    const warnings = diagnostics.filter((d) => d.type === "AVISO");
    const status = complianceReport.overallStatus;
    if (errors.length > 0 || status === "INVALID") {
      toast.error(
        `Status [${status}]: ${errors.length} erro(s), ${warnings.length} aviso(s). Verifique diagnósticos e conformidade.`,
      );
    } else if (
      status === "INCOMPLETE" ||
      status === "REQUIRES_ENGINEERING_REVIEW" ||
      status === "NOT_VERIFIABLE"
    ) {
      toast.warning(
        `Status [${status}]: ${complianceReport.findings.length} ponto(s) normativo(s) requerem dados ou revisão técnica.`,
      );
    } else if (warnings.length > 0 || status === "WARNING") {
      toast.warning(`Status [${status}]: ${warnings.length} aviso(s) identificados.`);
    } else {
      toast.success("Status [VALID]: Topologia e critérios verificáveis conformes.");
    }
  }, [diagnostics, complianceReport]);

  const handleSave = useCallback(() => {
    toast.success(
      `Projeto "${doc.metadata.title || t("drawingPages.untitledProject")}" salvo no documento ativo.`,
    );
  }, [doc.metadata.title, t]);

  const hasSelection = selectedNodeIds.length > 0 || selectedEdgeIds.length > 0;

  const handleDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
  }, []);

  const getDefaultInsertionPosition = useCallback(() => {
    const existing = Object.values(useDiagramStore.getState().doc.nodes).filter(
      (node) => node.sheet === effectiveSheet && pageIdOf(node) === currentPageRef.current,
    );
    const rect = hostRef.current?.getBoundingClientRect();
    const center =
      existing.length > 0
        ? {
            x: Math.max(...existing.map((node) => node.position.x)) + 240,
            y: Math.min(...existing.map((node) => node.position.y)),
          }
        : rect
          ? (stageRef.current?.screenToWorld(rect.width / 2, rect.height / 3) ?? {
              x: 2000,
              y: 2000,
            })
          : { x: 2000, y: 2000 };

    return { x: snapToGrid(center.x), y: snapToGrid(center.y) };
  }, [effectiveSheet]);

  // Kit de partida por toque/clique: insere no centro da área visível do canvas.
  useEffect(() => {
    const handler = (evt: Event) => {
      const kind = (evt as CustomEvent<{ kind?: unknown }>).detail?.kind;
      if (kind !== "dol" && kind !== "star_delta" && kind !== "reversing") return;
      const kit = assignKitTags(
        useDiagramStore.getState().doc,
        buildStarterKit(kind, getDefaultInsertionPosition(), effectiveSheet, (k) =>
          defaultNodeParams(k),
        ),
      );
      dispatch(
        cmd.batch([
          ...kit.nodes.map((node) => ({ type: "AddNode" as const, node: onCurrentPage(node) })),
          ...kit.edges.map((edge) => ({ type: "AddEdge" as const, edge })),
        ]),
      );
      // Mostra o kit inserido (independe do auto zoom, travado no celular).
      requestAnimationFrame(() =>
        requestAnimationFrame(() => stageRef.current?.fitView(kit.nodes, { recordHistory: false })),
      );
      if (window.matchMedia?.("(max-width: 1023px)").matches) {
        useEditorStore.getState().setPanelsCollapsed?.(true, true);
      }
    };
    window.addEventListener("eletricai-insert-kit", handler);
    return () => window.removeEventListener("eletricai-insert-kit", handler);
  }, [effectiveSheet, dispatch, onCurrentPage, getDefaultInsertionPosition]);

  // Inserção por clique/teclado usa o centro visível ou um espaço livre após os nós existentes.
  useEffect(() => {
    const handler = (evt: Event) => {
      const type = (evt as CustomEvent<{ type?: unknown }>).detail?.type;
      if (typeof type !== "string" || !isVoltaiComponentType(type)) return;

      const command = cmd.addNode({
        sheet: effectiveSheet,
        ...(currentPageRef.current !== DEFAULT_PAGE_ID ? { page: currentPageRef.current } : {}),
        position: getDefaultInsertionPosition(),
        params: defaultNodeParams(voltaiComponentToNodeKind(type)) as Parameters<
          typeof cmd.addNode
        >[0]["params"],
        label: type,
      });
      dispatch(command);
      if (command.type === "AddNode") {
        requestAnimationFrame(() =>
          requestAnimationFrame(() =>
            stageRef.current?.fitView([command.node], { recordHistory: false }),
          ),
        );
      }
      if (window.matchMedia?.("(max-width: 1023px)").matches) {
        useEditorStore.getState().setPanelsCollapsed?.(true, true);
      }
    };
    window.addEventListener("eletricai-insert-component", handler);
    return () => window.removeEventListener("eletricai-insert-component", handler);
  }, [effectiveSheet, dispatch, onCurrentPage, getDefaultInsertionPosition]);

  const handleDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      const kitType = e.dataTransfer.getData("application/eletricai-kit");
      const rawType = e.dataTransfer.getData("application/voltai-component");
      if (!kitType && (!rawType || !isVoltaiComponentType(rawType))) return;

      const host = hostRef.current;
      if (!host) return;
      const rect = host.getBoundingClientRect();
      const clientX = e.clientX - rect.left;
      const clientY = e.clientY - rect.top;

      const stage = stageRef.current;
      const world = stage?.screenToWorld(clientX, clientY) ?? {
        x: clientX + 2000 - rect.width / 2,
        y: clientY + 2000 - rect.height / 2,
      };
      const position = { x: snapToGrid(world.x), y: snapToGrid(world.y) };

      // Kit de partida: ramal completo e ligado, com tags únicas, num só comando (Ctrl+Z desfaz tudo).
      if (kitType === "dol" || kitType === "star_delta" || kitType === "reversing") {
        const kit = assignKitTags(
          useDiagramStore.getState().doc,
          buildStarterKit(kitType, position, effectiveSheet, (k) => defaultNodeParams(k)),
        );
        dispatch(
          cmd.batch([
            ...kit.nodes.map((node) => ({ type: "AddNode" as const, node: onCurrentPage(node) })),
            ...kit.edges.map((edge) => ({ type: "AddEdge" as const, edge })),
          ]),
        );
        return;
      }
      if (!isVoltaiComponentType(rawType)) return;
      const kind = voltaiComponentToNodeKind(rawType);

      dispatch(
        cmd.addNode({
          sheet: effectiveSheet,
          ...(currentPageRef.current !== DEFAULT_PAGE_ID ? { page: currentPageRef.current } : {}),
          position,
          params: defaultNodeParams(kind) as Parameters<typeof cmd.addNode>[0]["params"],
          label: rawType,
        }),
      );
    },
    [effectiveSheet, dispatch, onCurrentPage],
  );

  return (
    <div
      className="relative flex flex-col h-full w-full bg-[#0b0f17] select-none overflow-hidden"
      style={{ touchAction: "none" }}
      onDragOver={handleDragOver}
      onDrop={handleDrop}
    >
      {/* 1. CABEÇALHO DE ENGENHARIA INDUSTRIAL E BARRA DE ABAS */}
      <div className="z-20 shrink-0 flex items-center justify-between gap-2 px-3 h-11 bg-[#0e1626] border-b border-border/80 shadow-md overflow-x-auto scrollbar-none">
        {/* Abas Unifilar / Multifilar (no celular/tablet as abas do workspace já
            fazem isso — escondidas para não gastar uma linha inteira). */}
        <div className="hidden lg:flex items-center gap-1.5 h-full shrink-0">
          <button
            onClick={() => handleSwitchTab("unifilar")}
            className={`flex items-center gap-2 px-3 py-1.5 rounded-t text-xs font-semibold tracking-wide transition-all whitespace-nowrap ${
              effectiveSheet === "unifilar"
                ? "bg-[#162136] text-[#38bdf8] border-b-2 border-[#38bdf8] shadow-sm"
                : "text-muted-foreground hover:text-foreground hover:bg-[#162136]/50"
            }`}
          >
            <Lightning className="h-3.5 w-3.5 text-[#38bdf8]" />
            <span>{t("canvasToolbar.canvasUnifilar") || "Canvas Unifilar"}</span>
          </button>

          <button
            onClick={() => handleSwitchTab("multifilar")}
            className={`flex items-center gap-2 px-3 py-1.5 rounded-t text-xs font-semibold tracking-wide transition-all whitespace-nowrap ${
              effectiveSheet === "multifilar"
                ? "bg-[#162136] text-[#f97316] border-b-2 border-[#f97316] shadow-sm"
                : "text-muted-foreground hover:text-foreground hover:bg-[#162136]/50"
            }`}
          >
            <Pulse className="h-3.5 w-3.5 text-[#f97316]" />
            <span>{t("canvasToolbar.canvasMultifilar") || "Canvas Multifilar"}</span>
          </button>
        </div>

        {/* Informações Técnicas do Projeto */}
        <div className="hidden 2xl:flex items-center gap-2.5 text-xs font-mono shrink-0">
          <div className="flex items-center gap-1.5 px-2.5 py-1 rounded bg-[#131d2e] border border-border/60 text-foreground max-w-[220px]">
            <span className="text-muted-foreground font-semibold shrink-0">
              {t("canvasToolbar.project") || "PROJETO:"}
            </span>
            <span className="font-bold text-[#38bdf8] truncate">
              {doc.metadata.title && !/^[=\-_*\s]+$/.test(doc.metadata.title)
                ? doc.metadata.title
                : t("drawingPages.untitledProject")}
            </span>
          </div>

          <div className="flex items-center gap-1.5 px-2 py-1 rounded bg-[#131d2e] border border-border/60 text-foreground">
            <span className="text-muted-foreground font-semibold">
              {t("canvasToolbar.sheet") || "FOLHA:"}
            </span>
            <span className="font-bold">
              {t("drawingPages.sheetOf", {
                n: pages.find((p) => p.id === currentPageId)?.number ?? 1,
                total: pages.length,
              })}
            </span>
          </div>

          <div className="flex items-center gap-1.5 px-2 py-1 rounded bg-[#064e3b]/40 border border-[#059669]/60 text-[#34d399] font-medium">
            <span className="h-2 w-2 rounded-full bg-[#10b981]" />
            <span>{t("canvasToolbar.activeDoc") || "DOCUMENTO ATIVO"}</span>
          </div>
        </div>

        {/* Botões de Ação de Engenharia */}
        <div className="flex items-center gap-1.5 shrink-0">
          <Button
            size="sm"
            variant="outline"
            onClick={handleSave}
            className="h-8 gap-1.5 text-xs bg-[#131d2e] hover:bg-[#1c2b44] border-border/60 text-foreground"
          >
            <FloppyDisk className="h-3.5 w-3.5 text-[#38bdf8]" />
            <span className="hidden sm:inline">{t("common.save") || "Salvar"}</span>
          </Button>

          {/* List de Exportação */}
          <div className="relative">
            <Button
              size="sm"
              variant="outline"
              onClick={() => setExportMenuOpen((v) => !v)}
              className="h-8 gap-1.5 text-xs bg-[#131d2e] hover:bg-[#1c2b44] border-border/60 text-foreground"
            >
              <DownloadSimple className="h-3.5 w-3.5 text-[#38bdf8]" />
              <span className="hidden sm:inline">{t("common.export") || "Exportar"}</span>
              <CaretDown className="h-3 w-3 opacity-60" />
            </Button>

            {exportMenuOpen && (
              <div
                className="absolute right-0 top-9 z-50 w-52 rounded-md border border-border/80 bg-[#101929] p-1 shadow-lg text-xs"
                onPointerLeave={() => setExportMenuOpen(false)}
              >
                <button
                  onClick={handleExportPdf}
                  className="flex w-full items-center gap-2 rounded px-2.5 py-2 text-left hover:bg-[#1c2b44] text-foreground"
                >
                  <FileText className="h-4 w-4 text-[#ef4444]" />
                  <div>
                    <div className="font-semibold">Memorial de Cálculo PDF</div>
                    <div className="text-[10px] text-muted-foreground">
                      NBR 5410 com BOM e cabos
                    </div>
                  </div>
                </button>
                <button
                  onClick={handleExportSheetsPdf}
                  data-testid="export-sheets-pdf"
                  className="flex w-full items-center gap-2 rounded px-2.5 py-2 text-left hover:bg-[#1c2b44] text-foreground"
                >
                  <DownloadSimple className="h-4 w-4 text-[#38bdf8]" />
                  <div>
                    <div className="font-semibold">{t("drawingPages.pdfTitle")}</div>
                    <div className="text-[10px] text-muted-foreground">
                      {t("drawingPages.pdfHint")}
                    </div>
                  </div>
                </button>
                <button
                  onClick={handleExportSvg}
                  className="flex w-full items-center gap-2 rounded px-2.5 py-2 text-left hover:bg-[#1c2b44] text-foreground"
                >
                  <Pulse className="h-4 w-4 text-[#f97316]" />
                  <div>
                    <div className="font-semibold">Diagrama Vetorial SVG</div>
                    <div className="text-[10px] text-muted-foreground">
                      Padrão IEC 60617 em alta resolução
                    </div>
                  </div>
                </button>
                <button
                  onClick={handleExportDxf}
                  className="flex w-full items-center gap-2 rounded px-2.5 py-2 text-left hover:bg-[#1c2b44] text-foreground"
                >
                  <FileArchive className="h-4 w-4 text-[#38bdf8]" />
                  <div>
                    <div className="font-semibold">Arquivo CAD DXF</div>
                    <div className="text-[10px] text-muted-foreground">
                      CAD (DXF R12) com camadas elétricas
                    </div>
                  </div>
                </button>
              </div>
            )}
          </div>

          {/* Controles Reais de Simulação Elétrica do Circuito */}
          <div className="flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#131d2e] border border-border/60">
            {emergencyLatched ? (
              <div className="flex items-center gap-1.5 px-2 py-0.5 rounded bg-rose-950/80 border border-rose-500/70 text-[11px] font-mono font-bold text-rose-300 animate-pulse">
                <Octagon className="h-3.5 w-3.5 text-rose-400 fill-current" />
                <span>E-STOP ATUADO</span>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    const res = rearmEmergency("Operador");
                    if (res.success) toast.success(res.message);
                  }}
                  className="h-6 px-2 text-[10px] bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 border-amber-500/50 font-bold ml-1 cursor-pointer"
                  data-testid="canvas-rearm-btn"
                >
                  <ArrowCounterClockwise className="h-3 w-3 mr-1" />
                  {t("safety.rearm") || "Rearmar"}
                </Button>
              </div>
            ) : simulationStatus === "stopped" ? (
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  const check = canStartSimulation();
                  if (!check.allowed) {
                    toast.error(check.reason);
                    return;
                  }
                  setSimulationStatus("running");
                  toast.success("Simulação elétrica iniciada. Condutores energizados calculados.");
                }}
                className="h-7 px-2 gap-1.5 text-xs bg-emerald-950/60 hover:bg-emerald-900/60 border-emerald-500/40 text-emerald-400 font-semibold"
                title="Iniciar Simulação Elétrica"
                data-testid="start-simulation-btn"
              >
                <Play className="h-3 w-3 fill-current" />
                <span>{t("canvasToolbar.simulate") || "Simular"}</span>
              </Button>
            ) : simulationStatus === "running" ? (
              <div className="flex items-center gap-1">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setSimulationStatus("paused");
                    toast.info("Simulação pausada.");
                  }}
                  className="h-7 px-2 gap-1 text-xs bg-amber-950/60 hover:bg-amber-900/60 border-amber-500/40 text-amber-300 font-semibold"
                  title="Pausar Simulação"
                >
                  <Pause className="h-3 w-3 fill-current" />
                  <span>{t("canvasToolbar.pause") || "Pausar"}</span>
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setSimulationStatus("stopped");
                    toast.info("Simulação encerrada.");
                  }}
                  className="h-7 px-2 gap-1 text-xs bg-rose-950/60 hover:bg-rose-900/60 border-rose-500/40 text-rose-400 font-semibold"
                  title="Parar Simulação"
                >
                  <Square className="h-3 w-3 fill-current" />
                  <span>{t("canvasToolbar.stop") || "Parar"}</span>
                </Button>
                <Button
                  size="sm"
                  variant="destructive"
                  onClick={() => {
                    triggerEmergency(
                      "canvas_toolbar",
                      "Parada de emergência acionada na barra do canvas",
                    );
                    toast.error(
                      "PARADA DE EMERGÊNCIA ATUADA. Todos os circuitos foram desenergizados.",
                    );
                  }}
                  className="h-7 px-2 gap-1 text-xs bg-rose-600 hover:bg-rose-700 text-white font-bold tracking-wide"
                  title="PARADA DE EMERGÊNCIA (Corte imediato de atuadores)"
                  data-testid="canvas-estop-btn"
                >
                  <Octagon className="h-3.5 w-3.5 fill-current" />
                  <span>{t("safety.emergencyStop") || "E-STOP"}</span>
                </Button>
              </div>
            ) : (
              <div className="flex items-center gap-1">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    const check = canStartSimulation();
                    if (!check.allowed) {
                      toast.error(check.reason);
                      return;
                    }
                    setSimulationStatus("running");
                    toast.success("Simulação retomada.");
                  }}
                  className="h-7 px-2 gap-1 text-xs bg-emerald-950/60 hover:bg-emerald-900/60 border-emerald-500/40 text-emerald-400 font-semibold"
                  title="Retomar Simulação"
                >
                  <Play className="h-3 w-3 fill-current" />
                  <span>{t("canvasToolbar.resume") || "Retomar"}</span>
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setSimulationStatus("stopped");
                    toast.info("Simulação encerrada.");
                  }}
                  className="h-7 px-2 gap-1 text-xs bg-rose-950/60 hover:bg-rose-900/60 border-rose-500/40 text-rose-400 font-semibold"
                  title="Parar Simulação"
                >
                  <Square className="h-3 w-3 fill-current" />
                  <span>{t("canvasToolbar.stop") || "Parar"}</span>
                </Button>
                <Button
                  size="sm"
                  variant="destructive"
                  onClick={() => {
                    triggerEmergency(
                      "canvas_toolbar",
                      "Parada de emergência acionada na barra do canvas",
                    );
                    toast.error(
                      "PARADA DE EMERGÊNCIA ATUADA. Todos os circuitos foram desenergizados.",
                    );
                  }}
                  className="h-7 px-2 gap-1 text-xs bg-rose-600 hover:bg-rose-700 text-white font-bold tracking-wide"
                  title="PARADA DE EMERGÊNCIA (Corte imediato de atuadores)"
                  data-testid="canvas-estop-btn"
                >
                  <Octagon className="h-3.5 w-3.5 fill-current" />
                  <span>{t("safety.emergencyStop") || "E-STOP"}</span>
                </Button>
              </div>
            )}

            <Button
              size="icon"
              variant="ghost"
              onClick={() => {
                resetSimulationState();
                toast.success("Dispositivos e estados de simulação redefinidos.");
              }}
              className="h-7 w-7 text-muted-foreground hover:text-foreground"
              title="Redefinir Estado (Reset de Dispositivos)"
            >
              <ArrowCounterClockwise className="h-3 w-3" />
            </Button>
          </div>

          {/* Indicador de Status da Simulação */}
          {simulationStatus === "running" && (
            <div className="hidden xl:flex items-center gap-1.5 px-2 py-0.5 rounded bg-emerald-950/50 border border-emerald-500/40 text-[10px] font-mono font-semibold text-emerald-400 animate-pulse">
              <span className="h-2 w-2 rounded-full bg-emerald-400" />
              <span>
                ENERGIZADO ({energization.metrics.energizedCircuits}/
                {energization.metrics.totalEdges})
              </span>
            </div>
          )}
          {simulationStatus === "paused" && (
            <div className="hidden xl:flex items-center gap-1.5 px-2 py-0.5 rounded bg-amber-950/50 border border-amber-500/40 text-[10px] font-mono font-semibold text-amber-300">
              <span className="h-2 w-2 rounded-full bg-amber-400" />
              <span>PAUSADA (Ciclo #{simulationCycle})</span>
            </div>
          )}

          <Button
            size="sm"
            variant="outline"
            onClick={handleValidate}
            className="h-8 gap-1.5 text-xs bg-[#064e3b]/30 hover:bg-[#064e3b]/50 border-[#059669]/60 text-[#34d399]"
          >
            <CheckCircle className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Validar</span>
          </Button>

          {diagnostics.some((d) => d.type === "ERRO" || d.type === "AVISO") && (
            <AiFixButton
              batch={diagnostics
                .filter((d) => d.type === "ERRO" || d.type === "AVISO")
                .map((d) => buildDiagnosticContextFromMultifilar(d, doc.id || "proj_active"))}
              size="sm"
              variant="primary"
            />
          )}

          <Button
            size="icon"
            variant="ghost"
            onClick={() => window.dispatchEvent(new Event(OPEN_TITLE_BLOCK_EVENT))}
            className="hidden lg:inline-flex h-8 w-8 text-muted-foreground hover:text-foreground"
            title={t("drawingPages.titleBlockTitle")}
          >
            <Gear className="h-4 w-4" />
          </Button>

          <div className="h-4 w-px bg-border/60 mx-1" />

          {/* Ações de navegação rápida e Zoom */}
          <Button
            size="icon"
            variant={searchOpen ? "secondary" : "ghost"}
            onClick={() => setSearchOpen((v) => !v)}
            className="h-8 w-8 max-lg:order-first"
            title="Buscar equipamento por tag (Ctrl+F)"
            aria-label="Buscar equipamento por tag"
            data-testid="canvas-search-toggle"
          >
            <MagnifyingGlass className="size-3.5" />
          </Button>
          <Button
            size="icon"
            variant="ghost"
            onClick={undo}
            className="h-8 w-8 max-lg:order-first"
            aria-label="Desfazer"
            title="Desfazer (Ctrl+Z)"
          >
            <ArrowUUpLeft className="size-3.5" />
          </Button>
          <Button
            size="icon"
            variant="ghost"
            onClick={redo}
            className="h-8 w-8 max-lg:order-first"
            aria-label="Refazer"
            title="Refazer (Ctrl+Y)"
          >
            <ArrowUUpRight className="size-3.5" />
          </Button>
          <Button
            size="icon"
            variant={snapEnabled ? "secondary" : "ghost"}
            onClick={toggleSnap}
            className="h-8 w-8"
            title={`Snap ao Grid: ${snapEnabled ? "ATIVO" : "DESLIGADO"}`}
          >
            <Magnet className="size-3.5 text-[#38bdf8]" />
          </Button>

          {/* Controles Completos de Zoom & Enquadramento Inteligente */}
          <div
            className="flex items-center gap-0.5 border-l border-border/60 pl-1"
            data-testid="canvas-zoom-controls"
          >
            <Button
              size="icon"
              variant="ghost"
              onClick={() => stageRef.current?.zoomOut()}
              className="h-8 w-8"
              title="Afastar Zoom (-)"
              data-testid="canvas-zoom-out"
            >
              <MagnifyingGlassMinus className="size-3.5" />
            </Button>
            <span
              className="px-1.5 text-[10px] font-mono text-[#38bdf8] tabular-nums min-w-[38px] text-center"
              title="Nível de Zoom Atual"
              data-testid="canvas-zoom-percent"
            >
              {zoomPercent}%
            </span>
            <Button
              size="icon"
              variant="ghost"
              onClick={() => stageRef.current?.zoomIn()}
              className="h-8 w-8"
              title="Aproximar Zoom (+)"
              data-testid="canvas-zoom-in"
            >
              <MagnifyingGlassPlus className="size-3.5" />
            </Button>
            <Button
              size="icon"
              variant="ghost"
              onClick={() => stageRef.current?.resetZoom()}
              className="h-8 w-8 text-[10px] font-mono"
              title="Zoom 1:1 (100% · Ctrl+1)"
              data-testid="canvas-zoom-100"
            >
              1:1
            </Button>
            <Button
              size="icon"
              variant="ghost"
              onClick={() => stageRef.current?.previousZoom()}
              className="h-8 w-8"
              title="Restaurar Zoom Anterior"
              data-testid="canvas-zoom-prev"
            >
              <ArrowCounterClockwise className="size-3.5" />
            </Button>
            <Button
              size="icon"
              variant="ghost"
              onClick={() => stageRef.current?.fitView()}
              className="h-8 w-8"
              title="Enquadrar Tudo no Canvas (Ctrl+0)"
              data-testid="canvas-fit-all"
            >
              <ArrowsOutSimple className="size-3.5" />
            </Button>
            <Button
              size="icon"
              variant="ghost"
              disabled={selectedNodeIds.length === 0}
              onClick={() => stageRef.current?.fitSelection()}
              className="h-8 w-8"
              title="Enquadrar Seleção (Shift+2)"
              data-testid="canvas-fit-selection"
            >
              <FrameCorners className="size-3.5" />
            </Button>
            <Button
              size="icon"
              variant="ghost"
              disabled={selectedNodeIds.length === 0}
              onClick={() => stageRef.current?.fitNetwork()}
              className="h-8 w-8"
              title="Enquadrar Rede Conectada"
              data-testid="canvas-fit-network"
            >
              <GitBranch className="size-3.5" />
            </Button>
            <Button
              size="icon"
              variant="ghost"
              onClick={() => stageRef.current?.centerView()}
              className="h-8 w-8"
              title="Centralizar Diagrama"
              data-testid="canvas-center-view"
            >
              <Crosshair className="size-3.5" />
            </Button>
            <Button
              size="sm"
              variant={autoZoom ? "secondary" : "ghost"}
              onClick={() => setAutoZoom((v) => !v)}
              className="h-7 px-1.5 text-[10px] font-mono"
              title="Auto-Zoom ao Abrir/Importar/Gerar com IA"
              data-testid="canvas-auto-zoom"
            >
              AUTO
            </Button>
          </div>
        </div>
      </div>

      {effectiveSheet !== "ladder" && (
        <DrawingPageBar
          sheet={effectiveSheet}
          pages={pages}
          currentPageId={currentPageId}
          outsideCount={outsideCount}
          crossRefCount={crossRefs.length}
        />
      )}

      {/* 2. ÁREA CENTRAL DO CANVAS PIXI.JS (tema escuro técnico — ver render/palette.ts) */}
      <div className="relative flex-1 min-h-0 w-full overflow-hidden bg-[#0b1220]">
        <div ref={hostRef} className="absolute inset-0" aria-hidden={renderFailure !== null} />
        {renderFailure && (
          <DiagramCompatView
            doc={doc}
            sheet={effectiveSheet}
            reason={renderFailure}
            onRetry={() => {
              rendererModeRef.current = "full";
              liteRetriesRef.current = 0;
              setRenderFailure(null);
              setStageGeneration((g) => g + 1);
            }}
          />
        )}

        {/* Toolbar flutuante de apoio à direita */}
        <div
          className={`absolute bottom-16 left-3 z-10 max-w-[calc(100%-5.5rem)] flex-wrap gap-1 rounded-md border border-border/50 bg-[#101929]/95 p-1 shadow-md md:bottom-auto md:left-auto md:right-3 md:top-3 md:max-w-[calc(100%-1.5rem)] ${
            renderFailure ? "hidden" : hasSelection ? "flex" : "hidden md:flex"
          }`}
        >
          <Button
            size="icon"
            variant="ghost"
            disabled={selectedNodeIds.length === 0}
            onClick={() => selectedNodeIds.forEach((id) => rotateNode(id, 90))}
            className="h-9 w-9 md:h-7 md:w-7 text-white"
            title="Rotacionar 90° (R)"
            aria-label="Rotacionar 90°"
          >
            <ArrowClockwise className="size-3.5" />
          </Button>
          <Button
            size="icon"
            variant="ghost"
            disabled={selectedNodeIds.length === 0}
            onClick={duplicateNodes}
            className="h-9 w-9 md:h-7 md:w-7 text-white"
            title="Duplicar seleção (Ctrl+D) — Ctrl+C / Ctrl+V copiam e colam"
            aria-label="Duplicar seleção"
            data-testid="canvas-duplicate-selected"
          >
            <Copy className="size-3.5" />
          </Button>
          {selectedNodeIds.length >= 2 && (
            <AlignButtons count={selectedNodeIds.length} onAlign={alignNodes} />
          )}
          <Button
            size="icon"
            variant="ghost"
            disabled={!hasSelection}
            onClick={deleteSelected}
            className="h-9 w-9 md:h-7 md:w-7 text-destructive hover:bg-destructive/20"
            title="Excluir seleção (Del / Backspace)"
            aria-label="Excluir seleção"
            data-testid="canvas-delete-selected"
          >
            <Trash className="size-3.5" />
          </Button>
        </div>

        {/* Legenda de atalhos rápidos industrial */}
        {/* Atalhos de teclado/mouse: inúteis no toque e cobriam o desenho no celular. */}
        <div className="absolute bottom-3 left-3 z-10 hidden rounded-md border border-border/40 bg-[#0e1626]/95 px-3 py-1 text-[11px] font-mono text-muted-foreground shadow-sm lg:block">
          <span className="text-[#38bdf8]">{t("canvasHint.shiftDrag")}:</span>{" "}
          {t("canvasHint.marquee")} ·{" "}
          <span className="text-[#38bdf8]">{t("canvasHint.port")}:</span> {t("canvasHint.connect")}{" "}
          · <span className="text-[#38bdf8]">R:</span> {t("canvasHint.rotate")} ·{" "}
          <span className="text-[#38bdf8]">Del:</span> {t("canvasHint.delete")}
        </div>

        {searchOpen && (
          <NodeSearchPanel
            sheet={effectiveSheet}
            onPick={(id) => {
              focusNode(id);
              setSearchOpen(false);
            }}
            onClose={() => setSearchOpen(false)}
          />
        )}

        <ContextMenu onClose={closeContextMenu} hostRef={hostRef} />
      </div>

      {/* Modal de Configurações Técnicas do Diagrama */}
    </div>
  );
}

const ALIGN_ACTIONS: Array<{
  mode: AlignMode;
  label: string;
  Icon: typeof AlignLeft;
  min: number;
}> = [
  { mode: "left", label: "Alinhar à esquerda", Icon: AlignLeft, min: 2 },
  {
    mode: "centerX",
    label: "Centralizar na vertical (mesmo eixo X)",
    Icon: AlignCenterHorizontal,
    min: 2,
  },
  { mode: "right", label: "Alinhar à direita", Icon: AlignRight, min: 2 },
  { mode: "top", label: "Alinhar ao topo", Icon: AlignTop, min: 2 },
  {
    mode: "middleY",
    label: "Centralizar na horizontal (mesmo eixo Y)",
    Icon: AlignCenterVertical,
    min: 2,
  },
  { mode: "bottom", label: "Alinhar à base", Icon: AlignBottom, min: 2 },
  { mode: "distributeX", label: "Distribuir na horizontal", Icon: ArrowsOutLineHorizontal, min: 3 },
  { mode: "distributeY", label: "Distribuir na vertical", Icon: ArrowsOutLineVertical, min: 3 },
];

function AlignButtons({ count, onAlign }: { count: number; onAlign: (mode: AlignMode) => void }) {
  return (
    <div
      className="flex flex-wrap items-center gap-0.5 border-l border-border/60 pl-1"
      data-testid="canvas-align-tools"
    >
      {ALIGN_ACTIONS.filter((a) => count >= a.min).map(({ mode, label, Icon }) => (
        <Button
          key={mode}
          size="icon"
          variant="ghost"
          onClick={() => onAlign(mode)}
          className="h-9 w-9 md:h-7 md:w-7 text-white"
          title={label}
          aria-label={label}
          data-testid={`canvas-align-${mode}`}
        >
          <Icon className="size-3.5" />
        </Button>
      ))}
    </div>
  );
}

function NodeSearchPanel({
  sheet,
  onPick,
  onClose,
}: {
  sheet: SheetKind;
  onPick: (nodeId: string) => void;
  onClose: () => void;
}) {
  const doc = useDiagramStore((s) => s.doc);
  const [query, setQuery] = useState("");
  const hits = useMemo(() => searchDiagramNodes(doc, sheet, query), [doc, sheet, query]);
  const pages = useMemo(() => listPages(doc, sheet), [doc, sheet]);
  const pageNumber = (pageId?: string) =>
    pages.find((p) => p.id === (pageId ?? DEFAULT_PAGE_ID))?.number ?? 1;
  return (
    <div
      className="absolute left-3 right-3 top-3 z-30 rounded-md border border-border/70 bg-[#101929]/98 p-2 shadow-lg text-xs sm:right-auto sm:w-80"
      data-testid="canvas-search-panel"
      onPointerDown={(e) => e.stopPropagation()}
    >
      <div className="flex items-center gap-1.5">
        <MagnifyingGlass className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
        <input
          autoFocus
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && hits[0]) onPick(hits[0].id);
            if (e.key === "Escape") onClose();
          }}
          placeholder="Tag, nome ou tipo (ex.: K1, motor)"
          aria-label="Buscar equipamento por tag"
          data-testid="canvas-search-input"
          className="h-8 flex-1 min-w-0 rounded border border-border/60 bg-background px-2 text-foreground outline-none focus:border-primary"
        />
        <Button
          size="icon"
          variant="ghost"
          onClick={onClose}
          className="h-8 w-8 shrink-0"
          aria-label="Fechar busca"
          title="Fechar busca (Esc)"
        >
          <X className="h-3.5 w-3.5" />
        </Button>
      </div>
      {query.trim() && (
        <ul className="mt-1.5 max-h-60 overflow-y-auto" role="listbox">
          {hits.length === 0 ? (
            <li className="px-2 py-2 italic text-muted-foreground">
              Nenhum equipamento encontrado.
            </li>
          ) : (
            hits.map((h) => (
              <li key={h.id}>
                <button
                  type="button"
                  role="option"
                  aria-selected={false}
                  onClick={() => onPick(h.id)}
                  className="flex w-full min-h-9 items-center gap-2 rounded px-2 py-1 text-left hover:bg-[#1c2b44]"
                  data-testid="canvas-search-hit"
                >
                  <span className="font-mono font-bold text-[#38bdf8] shrink-0">
                    {h.tag || "—"}
                  </span>
                  <span className="truncate text-foreground">
                    {h.label && h.label.trim().toUpperCase() !== h.tag.toUpperCase()
                      ? h.label
                      : h.kind}
                  </span>
                  <span className="ml-auto shrink-0 text-[10px] text-muted-foreground">
                    {pageLabel(pageNumber(h.page))}
                  </span>
                </button>
              </li>
            ))
          )}
        </ul>
      )}
    </div>
  );
}

const pageLabel = (n: number) => `folha ${n}`;

function ContextMenu({
  onClose,
  hostRef,
}: {
  onClose: () => void;
  hostRef: React.RefObject<HTMLDivElement | null>;
}) {
  const ctx = useDiagramStore((s) => s.contextMenu);
  const deleteSelected = useDiagramStore((s) => s.deleteSelected);
  const rotateNode = useDiagramStore((s) => s.rotateNode);
  const setSelection = useDiagramStore((s) => s.setSelection);
  const selectedIds = useDiagramStore((s) => s.selectedNodeIds);
  const selectedEdgeIds = useDiagramStore((s) => s.selectedEdgeIds);

  const items = useMemo(() => {
    if (!ctx) return [];
    const onNode = ctx.nodeId != null;
    const onEdge = ctx.edgeId != null;
    return [
      onNode && {
        label: "Rotacionar 90°",
        run: () => {
          const id = ctx.nodeId!;
          if (!selectedIds.includes(id)) setSelection([id]);
          rotateNode(id, 90);
        },
      },
      onNode && {
        label: "Excluir componente",
        destructive: true,
        run: () => {
          const id = ctx.nodeId!;
          if (!selectedIds.includes(id)) setSelection([id], []);
          queueMicrotask(() => deleteSelected());
        },
      },
      onEdge && {
        label: "Excluir conexão",
        destructive: true,
        run: () => {
          const eid = ctx.edgeId!;
          if (!selectedEdgeIds.includes(eid)) setSelection([], [eid]);
          queueMicrotask(() => deleteSelected());
        },
      },
      !onNode &&
        !onEdge && {
          label: "Limpar seleção",
          run: () => setSelection([], []),
        },
    ].filter(Boolean) as Array<{ label: string; run: () => void; destructive?: boolean }>;
  }, [ctx, selectedIds, selectedEdgeIds, deleteSelected, rotateNode, setSelection]);

  if (!ctx) return null;
  void hostRef;
  return (
    <div
      role="menu"
      onPointerDown={(e) => e.stopPropagation()}
      style={{ left: ctx.x, top: ctx.y }}
      className="absolute z-30 min-w-[180px] rounded-md border border-border/60 bg-[#101929] p-1 text-sm shadow-lg"
    >
      {items.map((it) => (
        <button
          key={it.label}
          type="button"
          className={`block w-full rounded px-2 py-1.5 text-left hover:bg-accent ${
            it.destructive ? "text-destructive" : "text-foreground"
          }`}
          onClick={() => {
            it.run();
            onClose();
          }}
        >
          {it.label}
        </button>
      ))}
    </div>
  );
}

export function useDiagramSelection() {
  const [, setTick] = useState(0);
  useEffect(
    () =>
      useDiagramStore.subscribe(
        (s) => s.selectedNodeIds,
        () => setTick((t) => t + 1),
      ),
    [],
  );
  return useDiagramStore.getState().selectedNodeIds;
}
