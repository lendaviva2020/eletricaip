/**
 * Estado do tutorial guiado (efêmero) + marcação "já visto" por editor no
 * navegador. Nada vai ao servidor; sem localStorage o tutorial apenas não abre
 * sozinho (o botão Tutorial continua funcionando).
 */
import { create } from "zustand";
import type { WorkspaceMode } from "@/lib/workspace-data";
import {
  clampStep,
  tutorialEditorFor,
  tutorialSteps,
  type TutorialEditor,
} from "./editor-tutorials";

const SEEN_PREFIX = "eletricai:tutorial-seen:v2:";
/** Gravado pelo /onboarding ao criar o primeiro projeto: abre o tutorial do unifilar. */
const PENDING_KEY = "eletricai:tour-pending";

function storage(): Storage | null {
  try {
    return typeof window !== "undefined" ? window.localStorage : null;
  } catch {
    return null;
  }
}

export function hasSeenTutorial(editor: TutorialEditor): boolean {
  try {
    return storage()?.getItem(SEEN_PREFIX + editor) === "1";
  } catch {
    // Sem armazenamento, trata como visto para não reabrir a cada troca de aba.
    return true;
  }
}

export function markTutorialSeen(editor: TutorialEditor): void {
  try {
    storage()?.setItem(SEEN_PREFIX + editor, "1");
  } catch {
    /* armazenamento indisponível: sem efeito funcional */
  }
}

/** Chamado ao criar o primeiro projeto: o tutorial do unifilar abre no workspace. */
export function markTourPending(): void {
  try {
    storage()?.setItem(PENDING_KEY, "1");
  } catch {
    /* sem armazenamento o tutorial só não abre sozinho */
  }
}

export function consumeTourPending(): boolean {
  try {
    const s = storage();
    if (s?.getItem(PENDING_KEY) !== "1") return false;
    s.removeItem(PENDING_KEY);
    return true;
  } catch {
    return false;
  }
}

interface TutorialState {
  editor: TutorialEditor | null;
  step: number;
  open: (mode: WorkspaceMode) => void;
  next: () => void;
  back: () => void;
  /** Fecha e marca o tutorial do editor como visto (não reabre sozinho). */
  close: () => void;
}

export const useTutorialStore = create<TutorialState>((set, get) => ({
  editor: null,
  step: 0,
  open: (mode) => set({ editor: tutorialEditorFor(mode), step: 0 }),
  next: () => {
    const { editor, step } = get();
    if (!editor) return;
    const total = tutorialSteps(editor).length;
    if (step >= total - 1) {
      get().close();
      return;
    }
    set({ step: clampStep(step + 1, total) });
  },
  back: () => {
    const { editor, step } = get();
    if (!editor) return;
    set({ step: clampStep(step - 1, tutorialSteps(editor).length) });
  },
  close: () => {
    const { editor } = get();
    if (editor) markTutorialSeen(editor);
    set({ editor: null, step: 0 });
  },
}));

/** Abre o tutorial do editor informado (botão "Tutorial"). */
export function openEditorTutorial(mode: WorkspaceMode): void {
  useTutorialStore.getState().open(mode);
}
