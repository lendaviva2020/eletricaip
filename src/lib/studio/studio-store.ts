// ============================================================================
// ELÉTRICAI INDUSTRIAL OS — INDUSTRIAL ENGINEERING STUDIO STORE
// State Management for Canonical Project, IEC Compiler, Simulator & IDE Views
// Single Source of Truth (SSOT) Architecture with Real Persistence
// ============================================================================

import { create } from "zustand";
import type {
  IndustrialProject,
  CompilationResult,
  POU,
  Tag,
  SFCStep,
  SFCTransition,
  MotionAxis,
} from "./canonical/types";
import { CanonicalProjectService, type IntegrityCheckResult } from "./canonical/project-service";
import { IECCompilerPipeline } from "./iec/compiler/compiler-pipeline";
import { IECTaskScheduler } from "./iec/runtime/task-scheduler";
import { SFCEngine } from "./iec/sfc/sfc-engine";
import { MotionSimulator } from "./motion/motion-simulator";
import { useUnifiedProjectStore } from "../model/unified-store";
import { IndustrialProjectSchema } from "./canonical/types";
import { supabase } from "@/integrations/supabase/client";
import * as PouEdit from "./pou-editing";
import type { NewPouInput, NewTagInput } from "./pou-editing";
import * as AxisEdit from "./motion/axis-editing";
import type { AxisFormErrors, AxisFormInput } from "./motion/axis-editing";

export type AxisEditStoreResult = { ok: true; id: string } | { ok: false; errors: AxisFormErrors };

/** Simulador de um eixo sobre uma CÓPIA (o estado do projeto não é mutado pela simulação). */
function motionFor(project: IndustrialProject, axisId?: string | null): MotionSimulator | null {
  const axis = project.motionAxes.find((a) => a.id === axisId) ?? project.motionAxes[0];
  return axis ? new MotionSimulator({ ...axis }) : null;
}

export type StudioEditResult = { ok: true; id: string } | { ok: false; error: string };

/** Abas que o Studio realmente desenha; nomes antigos caem na aba equivalente. */
export function normalizeStudioTab(tab: StudioEditorTab): StudioEditorTab {
  switch (tab) {
    case "HMI_EDITOR":
      return "HMI_VIEW";
    case "SAFETY_ANALYSIS":
      return "SAFETY_ADVISOR";
    case "MOTION_CONTROL":
      return "MOTION_CONTROLLER";
    case "PROJECT_EXPLORER":
    case "POU_EDITOR":
    case "SIMULATION_MONITOR":
      return "ST_EDITOR";
    default:
      return tab;
  }
}

/** Ações S (armazenadas) de cada SFC durante a simulação. */
const sfcStoredActions = new Map<string, Set<string>>();

/** Uma máquina SFC por POU SFC do projeto. */
function buildSfcEngines(project: IndustrialProject): Record<string, SFCEngine> {
  sfcStoredActions.clear();
  const engines: Record<string, SFCEngine> = {};
  for (const p of project.pous) {
    if (p.language !== "SFC") continue;
    engines[p.id] = new SFCEngine(
      p.networks[0]?.sfcSteps ?? [],
      p.networks[0]?.sfcTransitions ?? [],
    );
  }
  return engines;
}

/** Chave antiga (o Studio IEC salvava SÓ no navegador). Lida uma vez para migrar. */
const LEGACY_LOCAL_KEY = (projectId: string) => `eletricai:studio:project:${projectId}`;

/** Autor real da versão: e-mail da sessão (nunca um nome inventado). */
async function resolveVersionAuthor(): Promise<string> {
  try {
    const { data } = await supabase.auth.getSession();
    const user = data.session?.user;
    return user?.email ?? user?.id ?? "usuário não identificado";
  } catch {
    return "usuário não identificado";
  }
}

export type StudioEditorTab =
  | "PROJECT_EXPLORER"
  | "DEVICE_TREE"
  | "POU_EDITOR"
  | "HMI_EDITOR"
  | "SIMULATION_MONITOR"
  | "SAFETY_ANALYSIS"
  | "MOTION_CONTROL"
  | "ST_EDITOR"
  | "SFC_EDITOR"
  | "HMI_VIEW"
  | "SAFETY_ADVISOR"
  | "MOTION_CONTROLLER"
  | "POU_LIST";

/**
 * Avaliador seguro de expressões booleanas e de comparação IEC para transições SFC e Debugger.
 * Não utiliza eval() nem new Function().
 */
export function evaluateSafeCondition(
  exprStr: string,
  getVariable: (name: string) => any,
): boolean {
  const trimmed = (exprStr || "").trim();
  if (!trimmed || trimmed === "TRUE" || trimmed === "1") return true;
  if (trimmed === "FALSE" || trimmed === "0") return false;

  // Prefixo NOT
  if (trimmed.startsWith("NOT ") || trimmed.startsWith("not ")) {
    return !evaluateSafeCondition(trimmed.slice(4), getVariable);
  }

  // Operador AND
  if (trimmed.includes(" AND ")) {
    const parts = trimmed.split(" AND ");
    return parts.every((p) => evaluateSafeCondition(p, getVariable));
  }

  // Operador OR
  if (trimmed.includes(" OR ")) {
    const parts = trimmed.split(" OR ");
    return parts.some((p) => evaluateSafeCondition(p, getVariable));
  }

  // Operadores de comparação: >=, <=, !=, <>, ==, =, >, <
  const compMatch = trimmed.match(
    /^([a-zA-Z0-9_.]+)\s*(>=|<=|!=|<>|==|=|(?<!<|>)>|(?<!<|>)<)\s*([a-zA-Z0-9_.]+)$/,
  );
  if (compMatch) {
    const leftRaw = compMatch[1];
    const op = compMatch[2];
    const rightRaw = compMatch[3];

    const resolveSide = (side: string): any => {
      if (side === "TRUE") return true;
      if (side === "FALSE") return false;
      if (!isNaN(Number(side))) return Number(side);
      const val = getVariable(side);
      return val !== undefined ? val : 0;
    };

    const leftVal = resolveSide(leftRaw);
    const rightVal = resolveSide(rightRaw);

    switch (op) {
      case ">=":
        return Number(leftVal) >= Number(rightVal);
      case "<=":
        return Number(leftVal) <= Number(rightVal);
      case "!=":
      case "<>":
        return leftVal != rightVal;
      case "==":
      case "=":
        return leftVal == rightVal;
      case ">":
        return Number(leftVal) > Number(rightVal);
      case "<":
        return Number(leftVal) < Number(rightVal);
    }
  }

  // Identificador isolado ou tag booleana
  const val = getVariable(trimmed);
  return Boolean(val);
}

export interface StudioState {
  project: IndustrialProject;
  activeTab: StudioEditorTab;
  selectedPouId: string | null;
  activePouId: string | null;
  selectedDeviceId: string | null;
  selectedTagId: string | null;

  // Persistência SSOT
  projectId: string | null;
  isDirty: boolean;
  persistenceState: "idle" | "saving" | "saved" | "error";
  lastSavedTimestamp: string | null;
  /**
   * Seção `iecStudio` lida do snapshot do servidor (valor bruto). Volta
   * intacta ao salvar enquanto o Studio não for aberto, para nunca ser apagada.
   */
  persisted: { projectId: string; raw: unknown } | null;
  /** Não nulo: o conteúdo salvo não pôde ser lido; salvar por cima é proibido. */
  loadError: string | null;
  /** Incrementado a cada "Salvar" para o autosave do projeto gravar no servidor. */
  saveRevision: number;

  // Compilador e Simulação
  isCompiling: boolean;
  compilationResult: CompilationResult | null;
  scheduler: IECTaskScheduler | null;
  sfcEngine: SFCEngine | null;
  /** Máquina SFC de cada POU SFC (chave = id da POU). */
  sfcEngines: Record<string, SFCEngine>;
  motionSimulator: MotionSimulator | null;
  isSimulating: boolean;
  simulationCycle: number;
  simulationCycleMs: number;
  simulatedTimeMs: number;
  forcedVariables: Record<string, any>;

  // Ações
  initProject: (projectId?: string | null) => Promise<void>;
  saveProject: () => Promise<boolean>;
  /** Chamado pelo carregamento do projeto com a seção `iecStudio` do servidor. */
  hydrateFromServer: (projectId: string, raw: unknown) => void;
  /** O que vai para o snapshot do projeto `projectId` (ou undefined). */
  getSnapshotSection: (projectId: string | null) => unknown;
  /** Resultado do autosave do projeto (servidor). */
  markPersisted: (ok: boolean) => void;
  markDirty: () => void;
  setActiveTab: (tab: StudioEditorTab) => void;
  selectPou: (pouId: string | null) => void;
  selectDevice: (deviceId: string | null) => void;
  selectTag: (tagId: string | null) => void;
  setCycleInterval: (ms: number) => void;

  updatePouSource: (pouId: string, newSourceST: string) => void;
  updatePouSourceST: (pouId: string, newSourceST: string) => void;
  renameTag: (tagId: string, newName: string) => void;
  renamePou: (pouId: string, newName: string) => void;
  mapIOChannelToTag: (channelId: string, tagId?: string) => void;
  validateProjectIntegrity: () => IntegrityCheckResult;

  // Edição (cria do zero)
  createPou: (input: NewPouInput) => StudioEditResult;
  deletePou: (pouId: string) => void;
  renamePouChecked: (pouId: string, newName: string) => StudioEditResult;
  createTag: (input: NewTagInput) => StudioEditResult;
  /** Eixo de movimento selecionado no painel Motion. */
  selectedAxisId: string | null;
  selectAxis: (axisId: string | null) => void;
  addMotionAxis: (input: AxisFormInput) => AxisEditStoreResult;
  updateMotionAxis: (axisId: string, input: AxisFormInput) => AxisEditStoreResult;
  deleteMotionAxis: (axisId: string) => void;
  deleteTag: (tagId: string) => void;
  addSfcStep: (pouId: string, name: string) => StudioEditResult;
  removeSfcStep: (pouId: string, stepId: string) => void;
  updateSfcStep: (
    pouId: string,
    stepId: string,
    patch: { name?: string; isInitial?: boolean },
  ) => void;
  setTransitionCondition: (pouId: string, transitionId: string, condition: string) => void;
  setSfcLoop: (pouId: string, enabled: boolean) => void;
  addSfcAction: (
    pouId: string,
    stepId: string,
    action: { variable: string; qualifier: "N" | "S" | "R" },
  ) => StudioEditResult;
  removeSfcAction: (pouId: string, stepId: string, actionId: string) => void;
  /** Gravação automática (sem nova versão no histórico). */
  autosave: () => void;

  // Compilação e Simulação
  compileProject: () => boolean;
  startSimulation: () => void;
  pauseSimulation: () => void;
  stepSimulation: (stepMs?: number) => void;
  resetSimulation: () => void;
  setSimulatedInput: (name: string, value: any) => void;
  forceVariable: (name: string, value: any) => void;
  unforceVariable: (name: string) => void;
}

export const useStudioStore = create<StudioState>((set, get) => {
  // Sem projeto aberto o Studio começa VAZIO (não há estação de exemplo).
  const initialProject = CanonicalProjectService.createEmptyProject("Novo projeto");
  const compileInit = IECCompilerPipeline.compile(initialProject);
  const initialScheduler = compileInit.compiledIR
    ? new IECTaskScheduler(compileInit.compiledIR)
    : null;

  const sfcPou = initialProject.pous.find((p) => p.language === "SFC");
  const sfcSteps: SFCStep[] = sfcPou?.networks[0]?.sfcSteps || [];
  const sfcTransitions: SFCTransition[] = sfcPou?.networks[0]?.sfcTransitions || [];
  const initialSfcEngine = new SFCEngine(sfcSteps, sfcTransitions);

  const initialMotion = motionFor(initialProject);

  return {
    project: initialProject,
    activeTab: "ST_EDITOR",
    selectedPouId: initialProject.pous[0]?.id || null,
    activePouId: initialProject.pous[0]?.id || null,
    selectedDeviceId: initialProject.controllers[0]?.id || null,
    selectedTagId: initialProject.tags[0]?.id || null,

    projectId: null,
    isDirty: false,
    persistenceState: "idle",
    lastSavedTimestamp: null,
    persisted: null,
    loadError: null,
    saveRevision: 0,

    isCompiling: false,
    compilationResult: compileInit.compilationResult,
    scheduler: initialScheduler,
    sfcEngine: initialSfcEngine,
    sfcEngines: buildSfcEngines(initialProject),
    motionSimulator: initialMotion,
    selectedAxisId: initialProject.motionAxes[0]?.id ?? null,
    isSimulating: false,
    simulationCycle: 0,
    simulationCycleMs: 20,
    simulatedTimeMs: 0,
    forcedVariables: {},

    initProject: async (projectId?: string | null) => {
      if (!projectId) return;
      const currentProj = get().project;
      if (currentProj.id === projectId && get().projectId === projectId) {
        return;
      }

      let loadedProject: IndustrialProject | null = null;
      let loadError: string | null = null;
      let migratedFromBrowser = false;

      // 1. Fonte da verdade: a seção `iecStudio` do snapshot do projeto no servidor.
      const persisted = get().persisted;
      if (persisted && persisted.projectId === projectId && persisted.raw != null) {
        const parsed = IndustrialProjectSchema.safeParse(persisted.raw);
        if (parsed.success) {
          loadedProject = parsed.data;
        } else {
          loadError =
            "A programação IEC salva neste projeto não pôde ser lida. Ela foi preservada no servidor e não será sobrescrita.";
        }
      }

      // 2. Migração única: versões antigas salvavam SÓ no navegador. O conteúdo
      // é lido daqui e passa a ser gravado no servidor no próximo salvamento.
      if (!loadedProject && !loadError && typeof window !== "undefined" && window.localStorage) {
        const stored = window.localStorage.getItem(LEGACY_LOCAL_KEY(projectId));
        if (stored) {
          try {
            const parsed = IndustrialProjectSchema.safeParse(JSON.parse(stored));
            if (parsed.success) {
              loadedProject = parsed.data;
              migratedFromBrowser = true;
            }
          } catch {
            // JSON local corrompido: segue para o modelo unificado.
          }
        }
      }

      // 2. Se não estiver no localStorage, adapta a partir do UnifiedProjectStore (SSOT)
      if (!loadedProject) {
        const unifiedDoc = useUnifiedProjectStore.getState().doc;
        if (unifiedDoc && unifiedDoc.metadata?.id === projectId) {
          loadedProject = CanonicalProjectService.fromUnifiedDoc(unifiedDoc);
        }
      }

      // 3. Fallback: cria projeto limpo correspondente ao projectId
      if (!loadedProject) {
        const unifiedDoc = useUnifiedProjectStore.getState().doc;
        const name =
          (unifiedDoc?.metadata?.id === projectId && unifiedDoc.metadata.name) ||
          "Projeto Industrial";
        loadedProject = CanonicalProjectService.createEmptyProject(name, undefined, projectId);
      }

      const comp = IECCompilerPipeline.compile(loadedProject);
      const sched = comp.compiledIR ? new IECTaskScheduler(comp.compiledIR) : null;
      const sfc = loadedProject.pous.find((p) => p.language === "SFC");
      const steps = sfc?.networks[0]?.sfcSteps || [];
      const trans = sfc?.networks[0]?.sfcTransitions || [];
      const sfcEng = new SFCEngine(steps, trans);
      const motion = motionFor(loadedProject);

      set({
        projectId,
        project: loadedProject,
        selectedPouId: loadedProject.pous[0]?.id || null,
        activePouId: loadedProject.pous[0]?.id || null,
        selectedDeviceId: loadedProject.controllers[0]?.id || null,
        selectedTagId: loadedProject.tags[0]?.id || null,
        compilationResult: comp.compilationResult,
        scheduler: sched,
        sfcEngine: sfcEng,
        sfcEngines: buildSfcEngines(loadedProject),
        motionSimulator: motion,
        selectedAxisId: loadedProject.motionAxes[0]?.id ?? null,
        isSimulating: false,
        simulationCycle: 0,
        simulatedTimeMs: 0,
        forcedVariables: {},
        loadError,
        // Conteúdo migrado do navegador fica "sujo" para ir ao servidor.
        isDirty: migratedFromBrowser,
        persistenceState: migratedFromBrowser ? "idle" : "saved",
        lastSavedTimestamp: migratedFromBrowser ? null : new Date().toLocaleTimeString(),
        saveRevision: migratedFromBrowser ? get().saveRevision + 1 : get().saveRevision,
      });
    },

    saveProject: async () => {
      if (get().loadError) {
        set({ persistenceState: "error" });
        return false;
      }
      set({ persistenceState: "saving" });
      try {
        // Novo objeto (antes o estado do store era mutado diretamente).
        const current = get().project;
        const updatedAt = new Date().toISOString();
        const activeVersion = current.activeVersion + 1;
        const base: IndustrialProject = { ...current, updatedAt, activeVersion };
        const checksum = CanonicalProjectService.computeDeterministicChecksum(base);
        const proj: IndustrialProject = {
          ...base,
          versionsHistory: [
            ...current.versionsHistory,
            {
              versionNumber: activeVersion,
              commitMessage: `Versão ${activeVersion} salva pelo Studio`,
              author: await resolveVersionAuthor(),
              timestamp: updatedAt,
              checksumSha256: checksum,
            },
          ],
        };

        // Sincroniza tags com o UnifiedProjectStore (SSOT)
        const unifiedStore = useUnifiedProjectStore.getState();
        for (const t of proj.tags) {
          unifiedStore.upsertTag({
            id: t.id,
            name: t.name,
            dataType: (t.dataType as any) || "BOOL",
            area: t.protocolAddress?.startsWith("%I")
              ? "I"
              : t.protocolAddress?.startsWith("%Q")
                ? "Q"
                : "M",
            address:
              t.protocolAddress || (t.dataType === "BOOL" ? `%MX_${t.name}` : `%MD_${t.name}`),
            unit: t.engineeringUnit,
            initialValue: (t.initialValue as any) ?? false,
            forced: t.isForced,
            retentive: false,
            description: t.description,
            linkedEquipmentId: t.equipmentId,
          });
        }
        // Sem `markSaved()` aqui: as tags alteradas precisam ir ao servidor pelo
        // autosave do projeto (antes ficavam marcadas como salvas sem gravar).

        // "saving" até o autosave do projeto confirmar a gravação no servidor
        // (ver `markPersisted`). Antes dizia "saved" gravando só no navegador.
        set((st) => ({
          project: proj,
          isDirty: false,
          persistenceState: "saving",
          saveRevision: st.saveRevision + 1,
        }));
        return true;
      } catch {
        set({ persistenceState: "error" });
        return false;
      }
    },

    markDirty: () => set({ isDirty: true, persistenceState: "idle" }),

    hydrateFromServer: (projectId, raw) => {
      const showingThisProject = get().projectId === projectId;
      set({
        persisted: { projectId, raw: raw ?? null },
        // Força o Studio a reler do servidor na próxima abertura.
        projectId: null,
        loadError: null,
      });
      if (showingThisProject) void get().initProject(projectId);
    },

    getSnapshotSection: (projectId) => {
      if (!projectId) return undefined;
      const st = get();
      // Studio aberto e lido com sucesso para este projeto: estado atual.
      // Cópia JSON pura: remove `undefined`/funções que o `z.json()` do
      // snapshot recusaria (o que quebraria todo o salvamento do projeto).
      if (st.projectId === projectId && !st.loadError) {
        return JSON.parse(JSON.stringify(st.project)) as unknown;
      }
      // Senão devolve exatamente o que veio do servidor (nunca apaga).
      if (st.persisted?.projectId === projectId && st.persisted.raw != null) {
        return st.persisted.raw;
      }
      return undefined;
    },

    markPersisted: (ok) => {
      const st = get();
      if (ok && st.projectId) {
        set({ persisted: { projectId: st.projectId, raw: st.project } });
      }
      if (st.persistenceState !== "saving") return;
      set(
        ok
          ? { persistenceState: "saved", lastSavedTimestamp: new Date().toLocaleTimeString() }
          : { persistenceState: "error" },
      );
    },

    setActiveTab: (tab) => set({ activeTab: normalizeStudioTab(tab) }),

    selectPou: (pouId) => {
      const p = get().project.pous.find((item) => item.id === pouId);
      // LD/FBD não têm editor no Studio IEC: a aba ST mostra a orientação.
      const tab: StudioEditorTab = p?.language === "SFC" ? "SFC_EDITOR" : "ST_EDITOR";
      set({ selectedPouId: pouId, activePouId: pouId, activeTab: tab });
    },

    selectDevice: (deviceId) => set({ selectedDeviceId: deviceId, activeTab: "DEVICE_TREE" }),
    selectTag: (tagId) => set({ selectedTagId: tagId }),
    setCycleInterval: (ms) => set({ simulationCycleMs: ms }),

    updatePouSource: (pouId, newSourceST) => {
      set({
        project: PouEdit.updatePouSource(get().project, pouId, newSourceST),
        isDirty: true,
        persistenceState: "idle",
      });
    },

    updatePouSourceST: (pouId, newSourceST) => {
      get().updatePouSource(pouId, newSourceST);
    },

    renameTag: (tagId, newName) => {
      const updated = CanonicalProjectService.renameEntity(get().project, "TAG", tagId, newName);
      set({ project: updated, isDirty: true, persistenceState: "idle" });
    },

    renamePou: (pouId, newName) => {
      const updated = CanonicalProjectService.renameEntity(get().project, "POU", pouId, newName);
      set({ project: updated, isDirty: true, persistenceState: "idle" });
    },

    mapIOChannelToTag: (channelId, tagId) => {
      const proj = get().project;
      for (const ctrl of proj.controllers) {
        for (const mod of ctrl.rackModules) {
          for (const ch of mod.channels) {
            if (ch.id === channelId) {
              ch.mappedTagId = tagId;
            }
          }
        }
      }
      set({
        project: { ...proj, updatedAt: new Date().toISOString() },
        isDirty: true,
        persistenceState: "idle",
      });
    },

    validateProjectIntegrity: () => {
      return CanonicalProjectService.validateReferentialIntegrity(get().project);
    },

    createPou: (input) => {
      const r = PouEdit.createPou(get().project, input);
      if (!r.ok) return r;
      set({
        project: r.project,
        sfcEngines: buildSfcEngines(r.project),
        selectedPouId: r.id,
        activePouId: r.id,
        activeTab: input.language === "SFC" ? "SFC_EDITOR" : "ST_EDITOR",
        isDirty: true,
        persistenceState: "idle",
      });
      return { ok: true, id: r.id };
    },

    deletePou: (pouId) => {
      const project = PouEdit.deletePou(get().project, pouId);
      const st = get();
      const nextId = st.activePouId === pouId ? (project.pous[0]?.id ?? null) : st.activePouId;
      const next = project.pous.find((p) => p.id === nextId);
      set({
        project,
        sfcEngines: buildSfcEngines(project),
        selectedPouId: nextId,
        activePouId: nextId,
        activeTab:
          st.activePouId === pouId
            ? next?.language === "SFC"
              ? "SFC_EDITOR"
              : "ST_EDITOR"
            : st.activeTab,
        isDirty: true,
        persistenceState: "idle",
      });
    },

    renamePouChecked: (pouId, newName) => {
      const r = PouEdit.renamePou(get().project, pouId, newName);
      if (!r.ok) return r;
      set({ project: r.project, isDirty: true, persistenceState: "idle" });
      return { ok: true, id: r.id };
    },

    createTag: (input) => {
      const r = PouEdit.createTag(get().project, input);
      if (!r.ok) return r;
      set({ project: r.project, isDirty: true, persistenceState: "idle" });
      return { ok: true, id: r.id };
    },

    selectAxis: (axisId) => {
      set({ selectedAxisId: axisId, motionSimulator: motionFor(get().project, axisId) });
    },

    addMotionAxis: (input) => {
      const r = AxisEdit.addMotionAxis(get().project, input);
      if (!r.ok) return r;
      set({
        project: r.project,
        selectedAxisId: r.id,
        motionSimulator: motionFor(r.project, r.id),
        isDirty: true,
        persistenceState: "idle",
      });
      return { ok: true, id: r.id };
    },

    updateMotionAxis: (axisId, input) => {
      const r = AxisEdit.updateMotionAxis(get().project, axisId, input);
      if (!r.ok) return r;
      set({
        project: r.project,
        selectedAxisId: axisId,
        motionSimulator: motionFor(r.project, axisId),
        isDirty: true,
        persistenceState: "idle",
      });
      return { ok: true, id: axisId };
    },

    deleteMotionAxis: (axisId) => {
      const project = AxisEdit.deleteMotionAxis(get().project, axisId);
      const next = project.motionAxes[0]?.id ?? null;
      set({
        project,
        selectedAxisId: next,
        motionSimulator: motionFor(project, next),
        isDirty: true,
        persistenceState: "idle",
      });
    },

    deleteTag: (tagId) => {
      set({
        project: PouEdit.deleteTag(get().project, tagId),
        isDirty: true,
        persistenceState: "idle",
      });
    },

    addSfcStep: (pouId, name) => {
      const r = PouEdit.addSfcStep(get().project, pouId, name);
      if (!r.ok) return r;
      set({
        project: r.project,
        sfcEngines: buildSfcEngines(r.project),
        isDirty: true,
        persistenceState: "idle",
      });
      return { ok: true, id: r.id };
    },
    removeSfcStep: (pouId, stepId) => {
      const project = PouEdit.removeSfcStep(get().project, pouId, stepId);
      set({
        project,
        sfcEngines: buildSfcEngines(project),
        isDirty: true,
        persistenceState: "idle",
      });
    },
    updateSfcStep: (pouId, stepId, patch) => {
      const project = PouEdit.updateSfcStep(get().project, pouId, stepId, patch);
      set({
        project,
        sfcEngines: buildSfcEngines(project),
        isDirty: true,
        persistenceState: "idle",
      });
    },
    setTransitionCondition: (pouId, transitionId, condition) => {
      const project = PouEdit.setTransitionCondition(get().project, pouId, transitionId, condition);
      set({
        project,
        sfcEngines: buildSfcEngines(project),
        isDirty: true,
        persistenceState: "idle",
      });
    },
    setSfcLoop: (pouId, enabled) => {
      const project = PouEdit.setSfcLoop(get().project, pouId, enabled);
      set({
        project,
        sfcEngines: buildSfcEngines(project),
        isDirty: true,
        persistenceState: "idle",
      });
    },
    addSfcAction: (pouId, stepId, action) => {
      const r = PouEdit.addSfcAction(get().project, pouId, stepId, action);
      if (!r.ok) return r;
      set({
        project: r.project,
        sfcEngines: buildSfcEngines(r.project),
        isDirty: true,
        persistenceState: "idle",
      });
      return { ok: true, id: r.id };
    },
    removeSfcAction: (pouId, stepId, actionId) => {
      const project = PouEdit.removeSfcAction(get().project, pouId, stepId, actionId);
      set({
        project,
        sfcEngines: buildSfcEngines(project),
        isDirty: true,
        persistenceState: "idle",
      });
    },

    autosave: () => {
      if (get().loadError || !get().isDirty) return;
      set((st) => ({
        isDirty: false,
        persistenceState: "saving",
        saveRevision: st.saveRevision + 1,
      }));
    },

    compileProject: () => {
      set({ isCompiling: true });
      const proj = get().project;
      const res = IECCompilerPipeline.compile(proj);
      const sched = res.compiledIR ? new IECTaskScheduler(res.compiledIR) : get().scheduler;
      // Programa com erro não substitui o que já estava rodando: pausa a simulação
      // para o usuário não achar que a versão nova está em execução.
      set({
        isCompiling: false,
        compilationResult: res.compilationResult,
        scheduler: res.compiledIR ? sched : null,
        sfcEngines: buildSfcEngines(proj),
        isSimulating: res.compiledIR ? get().isSimulating : false,
        simulationCycle: res.compiledIR ? get().simulationCycle : 0,
        simulatedTimeMs: res.compiledIR ? get().simulatedTimeMs : 0,
        project: { ...proj, lastCompilationResult: res.compilationResult },
      });
      return res.success;
    },

    startSimulation: () => {
      let sched = get().scheduler;
      if (!sched) {
        get().compileProject();
        sched = get().scheduler;
      }
      if (sched) {
        sched.start();
        set({ isSimulating: true });
      }
    },

    pauseSimulation: () => {
      const sched = get().scheduler;
      if (sched) {
        sched.pause();
        set({ isSimulating: false });
      }
    },

    stepSimulation: (stepMs?: number) => {
      const interval = stepMs || get().simulationCycleMs || 20;
      const sched = get().scheduler;
      if (sched) {
        sched.singleCycle(interval);
      }

      // Avança cada SFC: condições avaliadas sobre as variáveis da simulação e
      // ações aplicadas a variáveis BOOL (N = ativa enquanto o passo está ativo,
      // S = liga e mantém, R = desliga). Ação no formato `X := valor` executa
      // enquanto o passo está ativo.
      if (sched) {
        const read = (name: string) => {
          const key = Object.keys(sched.globalVariables).find(
            (k) => k.toLowerCase() === name.toLowerCase(),
          );
          return key !== undefined ? sched.globalVariables[key] : sched.inputProcessImage[name];
        };
        const write = (name: string, value: boolean | number | string) => {
          const key =
            Object.keys(sched.globalVariables).find(
              (k) => k.toLowerCase() === name.toLowerCase(),
            ) ?? name;
          if (sched.forcedVariables[key] !== undefined) return; // forçado prevalece
          sched.globalVariables[key] = value;
          sched.outputProcessImage[key] = value;
        };
        const project = get().project;
        for (const [pouId, engine] of Object.entries(get().sfcEngines)) {
          const pou = project.pous.find((p) => p.id === pouId);
          const steps = pou?.networks[0]?.sfcSteps ?? [];
          engine.executeCycle(
            interval,
            (cond) => evaluateSafeCondition(cond, read),
            () => {},
          );
          const stored = sfcStoredActions.get(pouId) ?? new Set<string>();
          sfcStoredActions.set(pouId, stored);
          const nTargets = new Map<string, boolean>();
          for (const step of steps) {
            const active = engine.isStepActive(step.id);
            for (const action of step.actions) {
              const body = (action.stCode || action.actionName || "").trim();
              if (body.includes(":=")) {
                if (!active) continue;
                const [varName, valStr] = body.split(":=").map((x) => x.trim().replace(/;$/, ""));
                const u = valStr.toUpperCase();
                write(
                  varName,
                  u === "TRUE"
                    ? true
                    : u === "FALSE"
                      ? false
                      : Number.isFinite(Number(valStr))
                        ? Number(valStr)
                        : 0,
                );
                continue;
              }
              if (action.qualifier === "S" && active) stored.add(body);
              else if (action.qualifier === "R" && active) stored.delete(body);
              else if (action.qualifier !== "S" && action.qualifier !== "R") {
                nTargets.set(body, (nTargets.get(body) ?? false) || active);
              }
            }
          }
          const names = new Set<string>([...nTargets.keys()]);
          for (const step of steps)
            for (const a of step.actions)
              if (a.qualifier === "S" || a.qualifier === "R") names.add(a.actionName);
          for (const name of names) write(name, stored.has(name) || (nTargets.get(name) ?? false));
        }
      }

      // Avança Motion
      const motion = get().motionSimulator;
      if (motion) {
        motion.update(interval / 1000);
      }

      set({
        simulationCycle: sched ? sched.cycleCount : get().simulationCycle + 1,
        simulatedTimeMs: sched ? sched.totalSimulatedTimeMs : get().simulatedTimeMs + interval,
      });
    },

    resetSimulation: () => {
      const sched = get().scheduler;
      if (sched) {
        sched.reset();
      }
      set({
        isSimulating: false,
        simulationCycle: 0,
        simulatedTimeMs: 0,
        forcedVariables: {},
        sfcEngines: buildSfcEngines(get().project),
      });
    },

    setSimulatedInput: (name, value) => {
      const sched = get().scheduler;
      if (sched) {
        sched.setSimulatedInput(name, value);
        const proj = get().project;
        const tag = proj.tags.find((t) => t.name === name);
        if (tag) tag.currentValue = value;
      }
    },

    forceVariable: (name, value) => {
      const sched = get().scheduler;
      if (sched) {
        sched.forceVariable(name, value);
        const proj = get().project;
        const tag = proj.tags.find((t) => t.name === name);
        if (tag) {
          tag.isForced = true;
          tag.forcedValue = value;
        }
        set({ forcedVariables: { ...get().forcedVariables, [name]: value } });
      }
    },

    unforceVariable: (name) => {
      const sched = get().scheduler;
      if (sched) {
        sched.unforceVariable(name);
        const proj = get().project;
        const tag = proj.tags.find((t) => t.name === name);
        if (tag) {
          tag.isForced = false;
          tag.forcedValue = undefined;
        }
        const updated = { ...get().forcedVariables };
        delete updated[name];
        set({ forcedVariables: updated });
      }
    },
  };
});
