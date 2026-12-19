import React, { useState } from "react";
import { useStudioStore } from "../../lib/studio/studio-store";
import {
  ArrowDown,
  Lightning,
  Plus,
  Trash,
  Flag,
  ArrowCounterClockwise,
  WarningCircle,
} from "@phosphor-icons/react";

interface SfcEditorProps {
  pouId: string;
}

const inputCls =
  "bg-[#0d1017] border border-zinc-700 rounded px-2 h-8 text-xs text-zinc-100 placeholder-zinc-500 focus:outline-none focus:border-amber-500 min-w-0";
const iconBtn =
  "h-8 w-8 [@media(pointer:coarse)]:h-9 [@media(pointer:coarse)]:w-9 grid place-items-center rounded text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800 shrink-0";

export const SfcEditor: React.FC<SfcEditorProps> = ({ pouId }) => {
  const project = useStudioStore((s) => s.project);
  const engine = useStudioStore((s) => s.sfcEngines[pouId]);
  const isSimulating = useStudioStore((s) => s.isSimulating);
  const simulationCycle = useStudioStore((s) => s.simulationCycle);
  const addSfcStep = useStudioStore((s) => s.addSfcStep);
  const removeSfcStep = useStudioStore((s) => s.removeSfcStep);
  const updateSfcStep = useStudioStore((s) => s.updateSfcStep);
  const setTransitionCondition = useStudioStore((s) => s.setTransitionCondition);
  const setSfcLoop = useStudioStore((s) => s.setSfcLoop);
  const addSfcAction = useStudioStore((s) => s.addSfcAction);
  const removeSfcAction = useStudioStore((s) => s.removeSfcAction);

  const [newStep, setNewStep] = useState("");
  const [stepError, setStepError] = useState<string | null>(null);
  const [actionDraft, setActionDraft] = useState<
    Record<string, { variable: string; qualifier: "N" | "S" | "R" }>
  >({});
  const [actionError, setActionError] = useState<Record<string, string>>({});

  const pou = project.pous.find((p) => p.id === pouId);
  const steps = pou?.networks[0]?.sfcSteps ?? [];
  const transitions = pou?.networks[0]?.sfcTransitions ?? [];
  void simulationCycle;
  const sfcState = engine ? engine.getState() : null;
  const tagNames = new Set(project.tags.map((t) => t.name.toLowerCase()));

  const initial = steps.find((s) => s.isInitial) ?? steps[0];
  const last = steps[steps.length - 1];
  const loopTransition =
    initial && last && initial.id !== last.id
      ? transitions.find((t) => t.fromStepIds.includes(last.id) && t.toStepIds.includes(initial.id))
      : undefined;

  const submitStep = (e: React.FormEvent) => {
    e.preventDefault();
    const r = addSfcStep(pouId, newStep);
    if (!r.ok) {
      setStepError(r.error);
      return;
    }
    setStepError(null);
    setNewStep("");
  };

  const submitAction = (stepId: string) => {
    const draft = actionDraft[stepId] ?? { variable: "", qualifier: "N" as const };
    const r = addSfcAction(pouId, stepId, draft);
    if (!r.ok) {
      setActionError((m) => ({ ...m, [stepId]: r.error }));
      return;
    }
    setActionError((m) => ({ ...m, [stepId]: "" }));
    setActionDraft((m) => ({ ...m, [stepId]: { variable: "", qualifier: draft.qualifier } }));
  };

  const conditionEditor = (id: string, value: string, label: string) => (
    <label className="flex items-center gap-2 w-full max-w-md">
      <span className="text-[11px] text-zinc-500 shrink-0">{label}</span>
      <input
        defaultValue={value}
        key={`${id}-${value}`}
        onBlur={(e) => {
          if (e.target.value.trim() && e.target.value !== value)
            setTransitionCondition(pouId, id, e.target.value);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") (e.target as HTMLInputElement).blur();
        }}
        aria-label={label}
        placeholder="Condição em ST (ex.: Sensor_Nivel AND NOT Falha)"
        className={`${inputCls} flex-1 font-mono`}
      />
    </label>
  );

  if (!pou) {
    return (
      <div className="h-full flex items-center justify-center text-zinc-500 text-sm p-6">
        POU não encontrada.
      </div>
    );
  }

  return (
    <div className="flex flex-col h-full min-h-0 bg-[#18181b] text-zinc-200">
      <div className="flex flex-wrap items-center justify-between gap-2 px-2 sm:px-4 py-1.5 border-b border-zinc-800 bg-[#121215]">
        <div className="flex items-center gap-2 min-w-0">
          <Lightning className="w-5 h-5 text-amber-400 shrink-0" />
          <span className="font-semibold text-sm text-zinc-100 truncate">{pou.name}</span>
          <span className="text-[10px] px-1.5 py-0.5 rounded bg-zinc-800 text-zinc-400 font-mono">
            SFC
          </span>
          {isSimulating && (
            <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-950/60 text-emerald-300 border border-emerald-800">
              Simulando
            </span>
          )}
        </div>
        <form onSubmit={submitStep} className="flex items-center gap-1.5">
          <input
            value={newStep}
            onChange={(e) => setNewStep(e.target.value)}
            placeholder="Nome do passo (ex.: Enchendo)"
            aria-label="Nome do novo passo"
            className={`${inputCls} w-44`}
          />
          <button
            type="submit"
            className="flex items-center gap-1 h-8 px-3 rounded text-xs font-semibold bg-amber-600 hover:bg-amber-500 text-white"
            data-testid="sfc-add-step"
          >
            <Plus className="w-4 h-4" /> Passo
          </button>
        </form>
      </div>
      {stepError && (
        <p role="alert" className="px-4 py-1 text-[11px] text-rose-400 bg-rose-950/30">
          {stepError}
        </p>
      )}

      <div className="flex-1 overflow-auto p-3 sm:p-6 bg-[#0e0e11]">
        {steps.length === 0 ? (
          <div className="max-w-md mx-auto text-center text-zinc-500 text-sm py-10">
            Sequência vazia. Adicione o primeiro passo (ele será o passo inicial) e depois as
            transições entre os passos.
          </div>
        ) : (
          <div className="max-w-2xl mx-auto flex flex-col items-stretch gap-2">
            {steps.map((step, idx) => {
              const active = sfcState ? sfcState.activeStepIds.has(step.id) : false;
              const timeMs = sfcState ? (sfcState.stepTimers.get(step.id) ?? 0) : 0;
              const outgoing = transitions.find(
                (t) =>
                  t.fromStepIds.includes(step.id) &&
                  steps[idx + 1] &&
                  t.toStepIds.includes(steps[idx + 1].id),
              );
              const draft = actionDraft[step.id] ?? { variable: "", qualifier: "N" as const };
              return (
                <React.Fragment key={step.id}>
                  <div
                    className={`rounded border p-2 sm:p-3 ${
                      active
                        ? "border-emerald-500 bg-emerald-950/30"
                        : "border-zinc-700 bg-[#141417]"
                    }`}
                    data-testid="sfc-step"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`grid place-items-center w-7 h-7 rounded font-mono text-xs font-bold ${
                          step.isInitial
                            ? "border-2 border-double border-amber-400"
                            : "border border-zinc-600"
                        }`}
                        title={step.isInitial ? "Passo inicial" : `Passo ${step.stepNumber}`}
                      >
                        {step.stepNumber}
                      </span>
                      <input
                        defaultValue={step.name}
                        key={`${step.id}-${step.name}`}
                        onBlur={(e) => {
                          const v = e.target.value.trim();
                          if (v && v !== step.name) updateSfcStep(pouId, step.id, { name: v });
                        }}
                        aria-label="Nome do passo"
                        className={`${inputCls} flex-1 font-semibold`}
                      />
                      {active && (
                        <span className="text-[11px] font-mono text-emerald-300">
                          ativo · {(timeMs / 1000).toFixed(1)} s
                        </span>
                      )}
                      {!step.isInitial && (
                        <button
                          type="button"
                          className={iconBtn}
                          title="Tornar passo inicial"
                          aria-label={`Tornar ${step.name} o passo inicial`}
                          onClick={() => updateSfcStep(pouId, step.id, { isInitial: true })}
                        >
                          <Flag className="w-4 h-4" />
                        </button>
                      )}
                      <button
                        type="button"
                        className={iconBtn}
                        title="Excluir passo"
                        aria-label={`Excluir passo ${step.name}`}
                        onClick={() => {
                          if (window.confirm(`Excluir o passo '${step.name}'?`))
                            removeSfcStep(pouId, step.id);
                        }}
                      >
                        <Trash className="w-4 h-4" />
                      </button>
                    </div>

                    <div className="mt-2 pl-0 sm:pl-9 space-y-1">
                      {step.actions.length === 0 && (
                        <p className="text-[11px] text-zinc-500">Sem ações neste passo.</p>
                      )}
                      {step.actions.map((a) => (
                        <div key={a.id} className="flex items-center gap-2 text-xs font-mono">
                          <span className="w-6 text-center rounded bg-zinc-800 text-amber-300">
                            {a.qualifier}
                          </span>
                          <span className="flex-1 truncate">{a.actionName}</span>
                          {!tagNames.has(a.actionName.toLowerCase()) && (
                            <span
                              className="flex items-center gap-1 text-[10px] text-amber-400 font-sans"
                              title="Crie uma tag BOOL com este nome para a ação ter efeito"
                            >
                              <WarningCircle className="w-3.5 h-3.5" /> sem tag
                            </span>
                          )}
                          <button
                            type="button"
                            className={iconBtn}
                            aria-label={`Remover ação ${a.actionName}`}
                            onClick={() => removeSfcAction(pouId, step.id, a.id)}
                          >
                            <Trash className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ))}
                      <form
                        className="flex flex-wrap items-center gap-1.5 pt-1"
                        onSubmit={(e) => {
                          e.preventDefault();
                          submitAction(step.id);
                        }}
                      >
                        <select
                          value={draft.qualifier}
                          onChange={(e) =>
                            setActionDraft((m) => ({
                              ...m,
                              [step.id]: { ...draft, qualifier: e.target.value as "N" | "S" | "R" },
                            }))
                          }
                          aria-label="Qualificador da ação"
                          className={`${inputCls} w-36`}
                        >
                          <option value="N">N — enquanto ativo</option>
                          <option value="S">S — liga e mantém</option>
                          <option value="R">R — desliga</option>
                        </select>
                        <input
                          value={draft.variable}
                          onChange={(e) =>
                            setActionDraft((m) => ({
                              ...m,
                              [step.id]: { ...draft, variable: e.target.value },
                            }))
                          }
                          list={`sfc-tags-${pouId}`}
                          placeholder="Variável BOOL"
                          aria-label="Variável da ação"
                          className={`${inputCls} flex-1`}
                        />
                        <button
                          type="submit"
                          className="h-8 px-2.5 rounded text-xs border border-zinc-700 bg-zinc-800 hover:bg-zinc-700"
                        >
                          + Ação
                        </button>
                      </form>
                      {actionError[step.id] && (
                        <p role="alert" className="text-[11px] text-rose-400">
                          {actionError[step.id]}
                        </p>
                      )}
                    </div>
                  </div>

                  {outgoing && (
                    <div className="flex flex-col items-center gap-1 py-1">
                      <ArrowDown className="w-4 h-4 text-zinc-500" />
                      {conditionEditor(outgoing.id, outgoing.conditionST, "Transição:")}
                      <ArrowDown className="w-4 h-4 text-zinc-500" />
                    </div>
                  )}
                </React.Fragment>
              );
            })}

            {steps.length > 1 && (
              <div className="mt-2 rounded border border-dashed border-zinc-700 p-2 space-y-2">
                <label className="flex items-center gap-2 text-xs">
                  <input
                    type="checkbox"
                    checked={Boolean(loopTransition)}
                    onChange={(e) => setSfcLoop(pouId, e.target.checked)}
                    className="w-4 h-4"
                  />
                  <ArrowCounterClockwise className="w-4 h-4 text-zinc-400" />
                  Voltar ao passo inicial depois do último
                </label>
                {loopTransition &&
                  conditionEditor(loopTransition.id, loopTransition.conditionST, "Retorno:")}
              </div>
            )}
          </div>
        )}
        <datalist id={`sfc-tags-${pouId}`}>
          {project.tags
            .filter((t) => t.dataType === "BOOL")
            .map((t) => (
              <option key={t.id} value={t.name} />
            ))}
        </datalist>
      </div>
    </div>
  );
};
