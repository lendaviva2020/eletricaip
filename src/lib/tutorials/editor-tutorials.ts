/**
 * Tutoriais guiados por editor (puro, sem React).
 *
 * Cada editor tem uma sequência de passos que o usuário percorre clicando em
 * OK, fazendo junto as ações no projeto DELE (nada é carregado pronto). Os
 * textos ficam nos catálogos i18n (`tutorial.<editor>.<passo>.title/body`);
 * aqui só ficam as chaves, os alvos de destaque e as verificações opcionais.
 */
import type { WorkspaceMode } from "@/lib/workspace-data";

/** Editores com tutorial (o alias legado `fbd` usa o do FB Electric Studio). */
export type TutorialEditor = Exclude<WorkspaceMode, "fbd">;

/** Verificações que mostram "Feito" quando o usuário já executou o passo. */
export type TutorialCheckId =
  | "unifilarHasNodes"
  | "unifilarHasEdges"
  | "ladderHasRungs"
  | "plcHasVariables"
  | "studioIecHasPous";

export interface TutorialStep {
  /** Identificador estável; compõe a chave i18n `tutorial.<editor>.<id>`. */
  readonly id: string;
  /**
   * Seletores CSS do elemento destacado, em ordem de preferência: o primeiro
   * visível na tela é usado (ex.: o painel no computador e a alça no celular).
   * Sem alvo visível, o cartão aparece sem destaque — o passo continua válido.
   */
  readonly targets?: readonly string[];
  /** Abre o painel lateral antes de destacar. */
  readonly reveal?: "left" | "right";
  /** Clica no alvo ao entrar no passo (só para ABAS de navegação, nunca ações). */
  readonly openTarget?: boolean;
  /** Mostra "Feito" quando a condição for verdadeira no projeto. */
  readonly check?: TutorialCheckId;
}

const tour = (name: string) => `[data-tour="${name}"]`;
const testid = (name: string) => `[data-testid="${name}"]`;

const LEFT = [tour("left-panel"), tour("left-panel-handle")] as const;
const RIGHT = [tour("right-panel"), tour("right-panel-handle")] as const;
const CANVAS = [tour("canvas")] as const;
const DOCK = [testid("unified-bottom-dock")] as const;
const AI = [tour("ai-chat")] as const;
const TUTORIAL_BUTTON = [tour("tutorial-button")] as const;
const SAVE = [testid("save-badge"), tour("tutorial-button")] as const;

const UNIFILAR: readonly TutorialStep[] = [
  { id: "welcome" },
  { id: "library", targets: LEFT, reveal: "left" },
  { id: "kits", targets: LEFT, reveal: "left", check: "unifilarHasNodes" },
  { id: "connect", targets: CANVAS, check: "unifilarHasEdges" },
  { id: "properties", targets: RIGHT, reveal: "right" },
  { id: "calculations", targets: DOCK },
  { id: "sheets", targets: [testid("drawing-page-bar"), ...CANVAS] },
  { id: "simulate", targets: [testid("start-simulation-btn"), ...CANVAS] },
  { id: "ai", targets: AI },
  { id: "export", targets: [testid("export-sheets-pdf"), ...SAVE] },
  { id: "done", targets: TUTORIAL_BUTTON },
];

const MULTIFILAR: readonly TutorialStep[] = [
  { id: "welcome" },
  { id: "fromUnifilar", targets: [tour("mode-unifilar")] },
  { id: "conductors", targets: CANVAS },
  { id: "edit", targets: RIGHT, reveal: "right" },
  { id: "terminals", targets: DOCK },
  { id: "done", targets: TUTORIAL_BUTTON },
];

const LADDER: readonly TutorialStep[] = [
  { id: "welcome" },
  { id: "sync", targets: [testid("ladder-unifilar-sync"), ...CANVAS] },
  { id: "addRung", targets: [testid("ladder-empty-add"), ...CANVAS], check: "ladderHasRungs" },
  { id: "instructions", targets: LEFT, reveal: "left" },
  { id: "address", targets: RIGHT, reveal: "right" },
  { id: "crossRef", targets: DOCK },
  { id: "test", targets: [testid("ladder-estop-trigger-btn"), ...CANVAS] },
  { id: "done", targets: TUTORIAL_BUTTON },
];

const FB_STUDIO: readonly TutorialStep[] = [
  { id: "welcome" },
  { id: "fromUnifilar", targets: [testid("compact-sync-unifilar"), ...LEFT], reveal: "left" },
  { id: "logic", targets: [tour("fb-tab-logic")], openTarget: true },
  { id: "library", targets: [testid("studio-library-select"), ...CANVAS] },
  { id: "connect", targets: CANVAS },
  { id: "hardware", targets: [tour("fb-tab-hardware")], openTarget: true },
  { id: "simulator", targets: [tour("fb-tab-simulator")], openTarget: true },
  { id: "st", targets: [tour("fb-tab-st")], openTarget: true },
  { id: "done", targets: TUTORIAL_BUTTON },
];

const STUDIO_IEC: readonly TutorialStep[] = [
  { id: "welcome" },
  {
    id: "explorer",
    targets: [tour("studio-explorer"), tour("studio-explorer-toggle")],
    check: "studioIecHasPous",
  },
  { id: "code", targets: CANVAS },
  { id: "build", targets: [tour("studio-build")] },
  { id: "devices", targets: [tour("studio-tab-devices")], openTarget: true },
  { id: "hmi", targets: [tour("studio-tab-hmi")], openTarget: true },
  { id: "safety", targets: [tour("studio-tab-safety")], openTarget: true },
  { id: "done", targets: TUTORIAL_BUTTON },
];

const PLC: readonly TutorialStep[] = [
  { id: "welcome" },
  { id: "hardware", targets: [tour("plc-tab-hardware")], openTarget: true },
  {
    id: "variables",
    targets: [tour("plc-tab-variables")],
    openTarget: true,
    check: "plcHasVariables",
  },
  { id: "blocks", targets: [tour("plc-tab-blocks")], openTarget: true },
  { id: "runtime", targets: [tour("plc-tab-runtime")], openTarget: true },
  { id: "export", targets: [tour("plc-export")] },
  { id: "done", targets: TUTORIAL_BUTTON },
];

const SCADA: readonly TutorialStep[] = [
  { id: "welcome" },
  {
    id: "overview",
    targets: [testid("scada-nav-overview"), testid("scada-mobile-nav")],
    openTarget: true,
  },
  {
    id: "motors",
    targets: [testid("scada-nav-motors"), testid("scada-mobile-nav")],
    openTarget: true,
  },
  { id: "hmi", targets: [testid("scada-nav-hmi"), testid("scada-mobile-nav")], openTarget: true },
  {
    id: "alarms",
    targets: [testid("scada-nav-alarms"), testid("scada-mobile-nav")],
    openTarget: true,
  },
  {
    id: "trends",
    targets: [testid("scada-nav-trends"), testid("scada-mobile-nav")],
    openTarget: true,
  },
  { id: "banner", targets: [testid("scada-os-status-bar")] },
  { id: "done", targets: TUTORIAL_BUTTON },
];

const SIM: readonly TutorialStep[] = [
  { id: "welcome" },
  { id: "charts", targets: CANVAS },
  { id: "scenarios", targets: [tour("sim-scenarios"), ...CANVAS] },
  { id: "bridge", targets: [tour("sim-bridge"), ...CANVAS] },
  { id: "studies", targets: [tour("sim-studies"), ...CANVAS] },
  { id: "done", targets: TUTORIAL_BUTTON },
];

const ALARMS: readonly TutorialStep[] = [
  { id: "welcome" },
  { id: "list", targets: CANVAS },
  { id: "origin", targets: [tour("mode-scada"), ...CANVAS] },
  { id: "done", targets: TUTORIAL_BUTTON },
];

export const EDITOR_TUTORIALS: Readonly<Record<TutorialEditor, readonly TutorialStep[]>> = {
  unifilar: UNIFILAR,
  multifilar: MULTIFILAR,
  ladder: LADDER,
  compactStudio: FB_STUDIO,
  studio: STUDIO_IEC,
  plc: PLC,
  scada: SCADA,
  sim: SIM,
  alarms: ALARMS,
};

/** Normaliza o modo do workspace para o editor do tutorial (alias `fbd`). */
export function tutorialEditorFor(mode: WorkspaceMode): TutorialEditor {
  return mode === "fbd" ? "compactStudio" : mode;
}

export function tutorialSteps(mode: WorkspaceMode): readonly TutorialStep[] {
  return EDITOR_TUTORIALS[tutorialEditorFor(mode)];
}

/** Chaves i18n de título e texto do passo. */
export function tutorialStepKeys(
  editor: TutorialEditor,
  stepId: string,
): { title: string; body: string } {
  return {
    title: `tutorial.${editor}.${stepId}.title`,
    body: `tutorial.${editor}.${stepId}.body`,
  };
}

/** Mantém o índice dentro dos limites do tutorial. */
export function clampStep(index: number, total: number): number {
  if (!Number.isFinite(index) || total <= 0) return 0;
  return Math.min(Math.max(0, Math.trunc(index)), total - 1);
}
