import React from "react";
import { useStudioStore } from "../../lib/studio/studio-store";
import { Sliders, Tag as TagIcon } from "@phosphor-icons/react";
import type { Tag } from "../../lib/studio/canonical/types";

interface HmiEditorProps {
  pageId?: string;
}

type TagValue = boolean | number | string | null | undefined;

const NUMERIC_TYPES = new Set([
  "SINT",
  "INT",
  "DINT",
  "LINT",
  "USINT",
  "UINT",
  "UDINT",
  "ULINT",
  "REAL",
  "LREAL",
  "BYTE",
  "WORD",
  "DWORD",
]);

/** Formata o valor publicado de uma tag; sem leitura → "—" (nunca um valor presumido). */
export function formatHmiTagValue(value: TagValue, unit: string): string {
  if (value === undefined || value === null || value === "") return "—";
  if (typeof value === "boolean") return value ? "1 (ligado)" : "0 (desligado)";
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return "—";
    const text = Number.isInteger(value) ? String(value) : value.toFixed(2);
    return unit ? `${text} ${unit}` : text;
  }
  return unit ? `${String(value)} ${unit}` : String(value);
}

/**
 * Painel de operação do Studio IEC. Mostra SOMENTE as tags criadas no projeto,
 * com o valor da simulação; o forçamento vale só para o simulador local.
 * Nenhum equipamento, tanque ou valor é inventado.
 */
export const HmiEditor: React.FC<HmiEditorProps> = () => {
  const { project, scheduler, isSimulating, forceVariable, unforceVariable, forcedVariables } =
    useStudioStore();

  const hmiPage = project.hmiPages[0];
  const tags: Tag[] = project.tags;

  const readValue = (tag: Tag): TagValue => {
    if (forcedVariables[tag.name] !== undefined) return forcedVariables[tag.name] as TagValue;
    const live = scheduler?.globalVariables[tag.name];
    if (live !== undefined) return live as TagValue;
    return tag.currentValue as TagValue;
  };

  return (
    <div className="flex flex-col h-full bg-[#141417] text-zinc-200" data-testid="studio-hmi">
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 bg-[#101013] border-b border-zinc-800">
        <div className="flex items-center gap-3 min-w-0">
          <Sliders className="w-5 h-5 text-indigo-400 shrink-0" />
          <span className="font-semibold text-sm text-zinc-100 truncate">
            {hmiPage?.name || "Tela de operação"}
          </span>
          <span className="text-xs px-2 py-0.5 rounded bg-zinc-800 text-zinc-400 font-mono">
            {isSimulating ? "Simulação em execução" : "Simulação parada"}
          </span>
        </div>
        <span className="text-[11px] text-amber-300/90">
          Forçar valor vale só para a simulação local.
        </span>
      </div>

      <div className="flex-1 overflow-auto p-4 md:p-6 bg-[#0d0d10]">
        {tags.length === 0 ? (
          <div
            className="mx-auto max-w-md mt-10 text-center text-sm text-zinc-400 flex flex-col items-center gap-3"
            data-testid="studio-hmi-empty"
          >
            <TagIcon className="w-8 h-8 text-zinc-600" />
            <p className="font-semibold text-zinc-200">Nenhuma tag no projeto ainda</p>
            <p>
              Crie as variáveis da sua lógica (no editor ST ou no explorador do projeto). Cada tag
              criada aparece aqui para você acompanhar e testar na simulação.
            </p>
          </div>
        ) : (
          <div className="grid gap-3 grid-cols-1 sm:grid-cols-2 xl:grid-cols-3">
            {tags.map((tag) => {
              const value = readValue(tag);
              const forced = forcedVariables[tag.name] !== undefined;
              const isBool = tag.dataType === "BOOL";
              const isNumeric = NUMERIC_TYPES.has(tag.dataType);
              return (
                <div
                  key={tag.id}
                  className="rounded-lg border border-zinc-800 bg-[#18181b] p-3 flex flex-col gap-2"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-mono text-xs font-bold text-zinc-100 truncate">
                        {tag.name}
                      </p>
                      <p className="text-[11px] text-zinc-500 truncate">
                        {tag.description || tag.code} · {tag.dataType}
                      </p>
                    </div>
                    {forced && (
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-950 text-amber-300 border border-amber-800 font-bold">
                        FORÇADO
                      </span>
                    )}
                  </div>
                  <p className="font-mono text-lg text-zinc-100">
                    {formatHmiTagValue(value, tag.engineeringUnit)}
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    {isBool && (
                      <>
                        <button
                          type="button"
                          className="h-9 px-3 rounded bg-zinc-800 hover:bg-zinc-700 text-xs"
                          onClick={() => forceVariable(tag.name, true)}
                        >
                          Forçar 1
                        </button>
                        <button
                          type="button"
                          className="h-9 px-3 rounded bg-zinc-800 hover:bg-zinc-700 text-xs"
                          onClick={() => forceVariable(tag.name, false)}
                        >
                          Forçar 0
                        </button>
                      </>
                    )}
                    {isNumeric && (
                      <input
                        type="number"
                        aria-label={`Forçar ${tag.name}`}
                        className="h-9 w-28 rounded bg-zinc-900 border border-zinc-700 px-2 text-xs font-mono"
                        placeholder="valor"
                        onKeyDown={(e) => {
                          if (e.key !== "Enter") return;
                          const n = Number((e.target as HTMLInputElement).value);
                          if (Number.isFinite(n)) forceVariable(tag.name, n);
                        }}
                      />
                    )}
                    {forced && (
                      <button
                        type="button"
                        className="h-9 px-3 rounded border border-zinc-700 text-xs"
                        onClick={() => unforceVariable(tag.name)}
                      >
                        Liberar
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
