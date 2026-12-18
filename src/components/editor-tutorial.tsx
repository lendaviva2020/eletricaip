/**
 * Tutorial guiado do editor ativo.
 *
 * - Abre sozinho na primeira visita a cada editor (e no unifilar após criar o
 *   primeiro projeto); depois, pelo botão "Tutorial" da barra de abas.
 * - NÃO bloqueia a tela: o usuário faz cada ação no próprio projeto enquanto
 *   lê o passo e clica em OK para seguir.
 * - Destaca o alvo do passo com um anel; sem alvo visível, só o cartão.
 */
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, CheckCircle, GraduationCap, X } from "@phosphor-icons/react";
import { useEditorStore } from "@/lib/editor/store";
import { useDiagramStore } from "@/lib/diagram/store";
import { usePlcStore } from "@/lib/plc/store";
import { useStudioStore } from "@/lib/studio/studio-store";
import { useI18n } from "@/lib/i18n";
import {
  tutorialEditorFor,
  tutorialStepKeys,
  tutorialSteps,
  type TutorialCheckId,
} from "@/lib/tutorials/editor-tutorials";
import {
  consumeTourPending,
  hasSeenTutorial,
  useTutorialStore,
} from "@/lib/tutorials/tutorial-store";

const MOBILE_MAX_WIDTH = 1023;

/** Primeiro elemento visível (com área) entre os seletores, na ordem dada. */
export function findVisibleTarget(selectors: readonly string[] | undefined): Element | null {
  if (!selectors || typeof document === "undefined") return null;
  for (const selector of selectors) {
    let nodes: NodeListOf<Element>;
    try {
      nodes = document.querySelectorAll(selector);
    } catch {
      continue;
    }
    for (const el of Array.from(nodes)) {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) return el;
    }
  }
  return null;
}

/** Automação de navegador (testes E2E) não recebe o tutorial automático. */
function isAutomatedBrowser(): boolean {
  try {
    return typeof navigator !== "undefined" && navigator.webdriver === true;
  } catch {
    return false;
  }
}

function useStepDone(check: TutorialCheckId | undefined): boolean {
  const nodes = useDiagramStore((s) => Object.keys(s.doc.nodes).length);
  const edges = useDiagramStore((s) => Object.keys(s.doc.edges).length);
  const rungs = useEditorStore((s) => s.rungs.length);
  const plcVariables = usePlcStore((s) => s.project.variables.length);
  const pous = useStudioStore((s) => s.project.pous.length);
  switch (check) {
    case "unifilarHasNodes":
      return nodes > 0;
    case "unifilarHasEdges":
      return edges > 0;
    case "ladderHasRungs":
      return rungs > 0;
    case "plcHasVariables":
      return plcVariables > 0;
    case "studioIecHasPous":
      return pous > 0;
    default:
      return false;
  }
}

export function EditorTutorial() {
  const { t } = useI18n();
  const mode = useEditorStore((s) => s.activeMode);
  const setPanelsCollapsed = useEditorStore((s) => s.setPanelsCollapsed);
  const editor = useTutorialStore((s) => s.editor);
  const stepIndex = useTutorialStore((s) => s.step);
  const openTutorial = useTutorialStore((s) => s.open);
  const next = useTutorialStore((s) => s.next);
  const back = useTutorialStore((s) => s.back);
  const close = useTutorialStore((s) => s.close);
  const [rect, setRect] = useState<DOMRect | null>(null);
  const okRef = useRef<HTMLButtonElement | null>(null);

  // Abertura automática: 1ª visita a cada editor (e unifilar após o onboarding).
  useEffect(() => {
    if (isAutomatedBrowser()) return;
    const target = tutorialEditorFor(mode);
    if (consumeTourPending()) {
      openTutorial("unifilar");
      return;
    }
    if (useTutorialStore.getState().editor) return;
    if (!hasSeenTutorial(target)) openTutorial(mode);
  }, [mode, openTutorial]);

  // Trocou de editor com o tutorial de outro aberto → fecha sem marcar o novo.
  useEffect(() => {
    if (editor && editor !== tutorialEditorFor(mode)) close();
  }, [mode, editor, close]);

  const steps = editor ? tutorialSteps(editor) : [];
  const current = steps[stepIndex];
  const done = useStepDone(current?.check);

  // Prepara a tela do passo: abre o painel indicado e, em abas, abre a aba.
  useEffect(() => {
    if (!current) return;
    const mobile = typeof window !== "undefined" && window.innerWidth <= MOBILE_MAX_WIDTH;
    const { leftCollapsed, rightCollapsed } = useEditorStore.getState();
    if (current.reveal === "left") setPanelsCollapsed(false, mobile ? true : rightCollapsed);
    else if (current.reveal === "right") setPanelsCollapsed(mobile ? true : leftCollapsed, false);
    else if (mobile) setPanelsCollapsed(true, true);
    if (current.openTarget) {
      const timer = window.setTimeout(() => {
        const el = findVisibleTarget(current.targets);
        if (el instanceof HTMLElement) el.click();
      }, 60);
      return () => window.clearTimeout(timer);
    }
  }, [current, setPanelsCollapsed]);

  // Mede o alvo (e acompanha rolagem, redimensionamento e trocas de layout).
  useLayoutEffect(() => {
    if (!current?.targets) {
      setRect(null);
      return;
    }
    const measure = () => {
      const el = findVisibleTarget(current.targets);
      setRect(el ? el.getBoundingClientRect() : null);
    };
    measure();
    const timers = [120, 400].map((ms) => window.setTimeout(measure, ms));
    const interval = window.setInterval(measure, 800);
    window.addEventListener("resize", measure);
    window.addEventListener("scroll", measure, true);
    return () => {
      timers.forEach((id) => window.clearTimeout(id));
      window.clearInterval(interval);
      window.removeEventListener("resize", measure);
      window.removeEventListener("scroll", measure, true);
    };
  }, [current]);

  useEffect(() => {
    if (current) okRef.current?.focus({ preventScroll: true });
  }, [current]);

  // Esc sai do tutorial.
  useEffect(() => {
    if (!editor) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [editor, close]);

  if (!editor || !current) return null;

  const keys = tutorialStepKeys(editor, current.id);
  const isFirst = stepIndex === 0;
  const isLast = stepIndex === steps.length - 1;
  const targetMissing = Boolean(current.targets) && !rect;
  // Cartão no topo quando o alvo está na metade de baixo da tela.
  const cardOnTop =
    rect !== null && typeof window !== "undefined" && rect.top > window.innerHeight * 0.55;

  return (
    <div className="fixed inset-0 z-[200] pointer-events-none" data-testid="editor-tutorial">
      {rect && (
        <div
          aria-hidden="true"
          data-testid="editor-tutorial-ring"
          className="absolute rounded-md ring-2 ring-primary ring-offset-2 ring-offset-background shadow-[0_0_0_4px_rgba(59,130,246,0.25)] motion-safe:animate-pulse transition-all duration-200"
          style={{
            top: Math.max(2, rect.top - 4),
            left: Math.max(2, rect.left - 4),
            width: Math.min(rect.width + 8, window.innerWidth - 4),
            height: Math.min(rect.height + 8, window.innerHeight - 4),
          }}
        />
      )}

      <div
        role="dialog"
        aria-modal="false"
        aria-labelledby="editor-tutorial-title"
        className={`pointer-events-auto absolute left-1/2 -translate-x-1/2 w-[min(28rem,calc(100vw-1rem))] rounded-lg border border-primary/40 bg-card shadow-2xl p-4 ${
          cardOnTop ? "top-3" : "bottom-3"
        }`}
      >
        <div className="flex items-start gap-2">
          <GraduationCap className="h-5 w-5 text-primary shrink-0 mt-0.5" aria-hidden="true" />
          <div className="flex-1 min-w-0">
            <p className="text-[10px] font-mono uppercase tracking-wider text-muted-foreground">
              {t("tutorial.ui.stepOf", { n: stepIndex + 1, total: steps.length })} ·{" "}
              {t(`workspace.modes.${editor}`)}
            </p>
            <h2 id="editor-tutorial-title" className="text-sm font-semibold text-foreground">
              {t(keys.title)}
            </h2>
          </div>
          <button
            type="button"
            onClick={close}
            aria-label={t("tutorial.ui.skip")}
            title={t("tutorial.ui.skip")}
            className="h-8 w-8 -mr-1 -mt-1 grid place-items-center rounded text-muted-foreground hover:text-foreground hover:bg-accent"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <p className="mt-2 text-[13px] leading-relaxed text-foreground/90 whitespace-pre-line">
          {t(keys.body)}
        </p>
        {targetMissing && (
          <p className="mt-2 text-[11px] text-muted-foreground">{t("tutorial.ui.notVisible")}</p>
        )}
        {current.check && (
          <p
            className={`mt-2 flex items-center gap-1 text-[11px] font-medium ${
              done ? "text-success" : "text-muted-foreground"
            }`}
            data-testid="editor-tutorial-check"
          >
            <CheckCircle className="h-3.5 w-3.5" weight={done ? "fill" : "regular"} />
            {done ? t("tutorial.ui.done") : t("tutorial.ui.tryIt")}
          </p>
        )}

        <div className="mt-3 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={close}
            className="h-9 px-3 rounded text-xs text-muted-foreground hover:text-foreground hover:bg-accent"
          >
            {t("tutorial.ui.skip")}
          </button>
          <div className="flex items-center gap-2">
            {!isFirst && (
              <button
                type="button"
                onClick={back}
                className="h-9 px-3 rounded border border-border text-xs flex items-center gap-1 hover:bg-accent"
              >
                <ArrowLeft className="h-3.5 w-3.5" /> {t("tutorial.ui.back")}
              </button>
            )}
            <button
              ref={okRef}
              type="button"
              onClick={next}
              data-testid="editor-tutorial-ok"
              className="h-9 px-4 rounded bg-primary text-primary-foreground text-xs font-semibold flex items-center gap-1 hover:bg-primary/90"
            >
              {isLast ? t("tutorial.ui.finish") : t("tutorial.ui.ok")}
              {!isLast && <ArrowRight className="h-3.5 w-3.5" />}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
