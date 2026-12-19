import { create } from "zustand";
import type { PlcVariable, PlcModule, PlcProgramBlock, PlcProject } from "./types";
import { createDefaultPlcProject, normalizePlcProject } from "./types";

/** Item selecionado no editor CLP (alimenta o painel de propriedades). */
export type PlcSelection =
  | { kind: "module"; id: string }
  | { kind: "variable"; id: string }
  | { kind: "block"; id: string }
  | null;

const HISTORY_LIMIT = 50;

/** Seleção/bloco ativo que deixaram de existir após desfazer/refazer. */
function prune(project: PlcProject, selection: PlcSelection, activeBlockId: string | null) {
  const exists = (sel: NonNullable<PlcSelection>) =>
    sel.kind === "module"
      ? project.rack.modules.some((m) => m.id === sel.id)
      : sel.kind === "variable"
        ? project.variables.some((v) => v.id === sel.id)
        : project.programBlocks.some((b) => b.id === sel.id);
  return {
    selection: selection && exists(selection) ? selection : null,
    activeBlockId:
      activeBlockId && project.programBlocks.some((b) => b.id === activeBlockId)
        ? activeBlockId
        : null,
  };
}

interface PlcStore {
  selection: PlcSelection;
  select: (sel: PlcSelection) => void;
  /** Desfazer/refazer das edições feitas no editor CLP. */
  past: PlcProject[];
  future: PlcProject[];
  /** Guarda o estado atual antes de uma edição do usuário (chamar ANTES de mutar). */
  recordUndo: () => void;
  undo: () => void;
  redo: () => void;
  moveModule: (id: string, delta: -1 | 1) => void;
  updateModule: (id: string, data: Partial<Pick<PlcModule, "label" | "params">>) => void;
  setVariables: (vars: PlcVariable[]) => void;
  setCycleTime: (ms: number) => void;
  project: PlcProject;
  activeTab: "dashboard" | "hardware" | "variables" | "blocks" | "xref" | "runtime";
  activeBlockId: string | null;
  setActiveTab: (tab: PlcStore["activeTab"]) => void;
  setActiveBlock: (id: string | null) => void;
  setProject: (project: PlcProject) => void;
  /** Mapa de E/S do Runtime (validado pelo chamador). */
  setIoMap: (ioMap: unknown) => void;
  addModule: (
    catalogKey: string,
    label: string,
    category: PlcModule["category"],
    channels: number,
  ) => void;
  removeModule: (id: string) => void;
  addVariable: (v: PlcVariable) => void;
  updateVariable: (id: string, data: Partial<PlcVariable>) => void;
  removeVariable: (id: string) => void;
  addBlock: (b: PlcProgramBlock) => void;
  updateBlock: (id: string, data: Partial<PlcProgramBlock>) => void;
  removeBlock: (id: string) => void;
}

// Bloco 12 — IDs únicos e colisão-livres. `crypto.randomUUID()` é nativo em
// todos os runtimes modernos (browser + Workers), mas mantemos um fallback
// determinístico (timestamp + counter + random) para qualquer ambiente legado
// onde `crypto` ou `randomUUID` não estejam disponíveis.
let modCounter = 0;
function genId(prefix: string): string {
  try {
    const c = typeof crypto !== "undefined" ? crypto : undefined;
    if (c && typeof c.randomUUID === "function") {
      return `${prefix}-${c.randomUUID()}`;
    }
  } catch {
    // ignore — usa fallback abaixo
  }
  modCounter++;
  return `${prefix}-${Date.now()}-${modCounter}-${Math.random().toString(36).slice(2, 8)}`;
}

export { genId as genPlcId };

export const usePlcStore = create<PlcStore>((set) => ({
  project: createDefaultPlcProject(),
  activeTab: "dashboard",
  activeBlockId: null,
  selection: null,
  past: [],
  future: [],

  setActiveTab: (tab) => set({ activeTab: tab }),
  setActiveBlock: (id) => set({ activeBlockId: id }),
  select: (selection) => set({ selection }),

  recordUndo: () =>
    set((s) => ({ past: [...s.past, s.project].slice(-HISTORY_LIMIT), future: [] })),
  undo: () =>
    set((s) => {
      const prev = s.past[s.past.length - 1];
      if (!prev) return {};
      return {
        project: prev,
        ...prune(prev, s.selection, s.activeBlockId),
        past: s.past.slice(0, -1),
        future: [s.project, ...s.future].slice(0, HISTORY_LIMIT),
      };
    }),
  redo: () =>
    set((s) => {
      const next = s.future[0];
      if (!next) return {};
      return {
        project: next,
        ...prune(next, s.selection, s.activeBlockId),
        future: s.future.slice(1),
        past: [...s.past, s.project].slice(-HISTORY_LIMIT),
      };
    }),

  // Carregar projeto (abertura/projeção do modelo canônico): normaliza dados
  // antigos e zera o histórico — desfazer nunca volta para outro projeto.
  setProject: (project) =>
    set((s) => {
      const normalized = normalizePlcProject(project);
      const same = JSON.stringify(normalized) === JSON.stringify(s.project);
      return same
        ? { project: normalized }
        : { project: normalized, past: [], future: [], selection: null };
    }),

  moveModule: (id, delta) =>
    set((s) => {
      const mods = [...s.project.rack.modules];
      const i = mods.findIndex((m) => m.id === id);
      const j = i + delta;
      if (i < 0 || j < 0 || j >= mods.length) return {};
      [mods[i], mods[j]] = [mods[j], mods[i]];
      return {
        project: {
          ...s.project,
          rack: { ...s.project.rack, modules: mods.map((m, k) => ({ ...m, slot: k + 1 })) },
        },
      };
    }),

  updateModule: (id, data) =>
    set((s) => ({
      project: {
        ...s.project,
        rack: {
          ...s.project.rack,
          modules: s.project.rack.modules.map((m) => (m.id === id ? { ...m, ...data } : m)),
        },
      },
    })),

  setVariables: (variables) => set((s) => ({ project: { ...s.project, variables } })),

  setCycleTime: (ms) =>
    set((s) => ({
      project: { ...s.project, cycleTimeMs: Math.min(10000, Math.max(1, Math.round(ms))) },
    })),
  setIoMap: (ioMap) => set((s) => ({ project: { ...s.project, ioMap } })),

  addModule: (catalogKey, label, category, channels) =>
    set((s) => {
      const mod: PlcModule = {
        id: genId("mod"),
        catalogKey,
        category,
        label,
        description: label,
        slot: s.project.rack.modules.length + 1,
        channels,
        params: {},
      };
      return {
        project: {
          ...s.project,
          rack: { ...s.project.rack, modules: [...s.project.rack.modules, mod] },
        },
      };
    }),

  removeModule: (id) =>
    set((s) => ({
      project: {
        ...s.project,
        rack: {
          ...s.project.rack,
          modules: s.project.rack.modules
            .filter((m) => m.id !== id)
            .map((m, k) => ({ ...m, slot: k + 1 })),
        },
      },
      selection: s.selection?.id === id ? null : s.selection,
    })),

  addVariable: (v) =>
    set((s) => ({ project: { ...s.project, variables: [...s.project.variables, v] } })),

  updateVariable: (id, data) =>
    set((s) => ({
      project: {
        ...s.project,
        variables: s.project.variables.map((v) => (v.id === id ? { ...v, ...data } : v)),
      },
    })),

  removeVariable: (id) =>
    set((s) => ({
      project: { ...s.project, variables: s.project.variables.filter((v) => v.id !== id) },
      selection: s.selection?.id === id ? null : s.selection,
    })),

  addBlock: (b) =>
    set((s) => ({ project: { ...s.project, programBlocks: [...s.project.programBlocks, b] } })),

  updateBlock: (id, data) =>
    set((s) => ({
      project: {
        ...s.project,
        programBlocks: s.project.programBlocks.map((b) => (b.id === id ? { ...b, ...data } : b)),
      },
    })),

  removeBlock: (id) =>
    set((s) => ({
      project: { ...s.project, programBlocks: s.project.programBlocks.filter((b) => b.id !== id) },
      selection: s.selection?.id === id ? null : s.selection,
      activeBlockId: s.activeBlockId === id ? null : s.activeBlockId,
    })),
}));
