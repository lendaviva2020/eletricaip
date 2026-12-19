import React, { useEffect, useMemo, useRef, useState } from "react";
import type { OnMount } from "@monaco-editor/react";
// Editor pelo carregador local (CSP de produção bloqueia o CDN padrão do Monaco).
import { LazyMonacoEditor as Editor } from "../canvases/lazy";
import { useStudioStore } from "../../lib/studio/studio-store";
import type { CompilerDiagnostic } from "../../lib/studio/canonical/types";
import {
  ST_KEYWORDS,
  ST_TYPES,
  declaredVariables,
  diagnosePou,
  monitoredValues,
  stCompletions,
  type StCompletionKind,
} from "../../lib/studio/st-editor-support";
import {
  Play,
  CheckCircle,
  WarningCircle,
  Code,
  ArrowClockwise,
  Table,
  Pulse,
} from "@phosphor-icons/react";

interface StEditorProps {
  pouId: string;
}

type MonacoApi = Parameters<OnMount>[1];
type MonacoEditorInstance = Parameters<OnMount>[0];
type Disposable = { dispose: () => void };

/** Fonte das sugestões: atualizada a cada render, lida pelo provedor global. */
const completionSource: {
  get: (source: string, afterDot?: string) => ReturnType<typeof stCompletions>;
} = { get: () => [] };
let completionProvider: Disposable | null = null;

function formatValue(v: boolean | number | string | null): string {
  if (v === null) return "—";
  if (typeof v === "boolean") return v ? "TRUE" : "FALSE";
  if (typeof v === "number") return Number.isInteger(v) ? String(v) : v.toFixed(3);
  return v;
}

export const StEditor: React.FC<StEditorProps> = ({ pouId }) => {
  const project = useStudioStore((s) => s.project);
  const updatePouSourceST = useStudioStore((s) => s.updatePouSourceST);
  const compileProject = useStudioStore((s) => s.compileProject);
  const isCompiling = useStudioStore((s) => s.isCompiling);
  const scheduler = useStudioStore((s) => s.scheduler);
  const isSimulating = useStudioStore((s) => s.isSimulating);
  const simulationCycle = useStudioStore((s) => s.simulationCycle);

  const currentPou = project.pous.find((p) => p.id === pouId);
  const source = currentPou?.rawSourceST ?? "";

  const [diagnostics, setDiagnostics] = useState<CompilerDiagnostic[]>([]);
  const [sidePanel, setSidePanel] = useState<"none" | "vars" | "monitor">("none");
  const editorRef = useRef<MonacoEditorInstance | null>(null);
  const monacoRef = useRef<MonacoApi | null>(null);

  completionSource.get = (text, afterDot) => stCompletions(project, text, afterDot);

  // Diagnóstico pelo mesmo compilador do botão "Compilar" (enxerga tags e
  // blocos de função do projeto), com atraso para não travar a digitação.
  useEffect(() => {
    const id = window.setTimeout(() => setDiagnostics(diagnosePou(project, pouId)), 300);
    return () => window.clearTimeout(id);
  }, [project, pouId]);

  // Sublinhado das linhas com erro/aviso no editor.
  useEffect(() => {
    const monaco = monacoRef.current;
    const model = editorRef.current?.getModel();
    if (!monaco || !model) return;
    monaco.editor.setModelMarkers(
      model,
      "iec-studio",
      diagnostics.map((d) => {
        const line = Math.min(Math.max(1, d.line || 1), model.getLineCount());
        const col = Math.max(1, d.column || 1);
        return {
          severity:
            d.severity === "ERROR" ? monaco.MarkerSeverity.Error : monaco.MarkerSeverity.Warning,
          message: d.message,
          startLineNumber: line,
          startColumn: col,
          endLineNumber: line,
          endColumn: model.getLineMaxColumn(line),
        };
      }),
    );
  }, [diagnostics]);

  // Clique num diagnóstico da aba "Compilação" leva à linha.
  useEffect(() => {
    const onReveal = (ev: Event) => {
      const detail = (ev as CustomEvent<{ pouId: string; line: number; column: number }>).detail;
      if (!detail || detail.pouId !== pouId) return;
      const ed = editorRef.current;
      if (!ed) return;
      ed.revealLineInCenter(detail.line);
      ed.setPosition({ lineNumber: detail.line, column: Math.max(1, detail.column) });
      ed.focus();
    };
    window.addEventListener("studio:reveal-line", onReveal);
    return () => window.removeEventListener("studio:reveal-line", onReveal);
  }, [pouId]);

  const vars = useMemo(() => declaredVariables(source), [source]);

  const monitor = useMemo(() => {
    void simulationCycle;
    if (!scheduler || !currentPou) return [];
    return monitoredValues(
      scheduler.localVariables[currentPou.name],
      scheduler.globalVariables,
      project.tags.map((t) => t.name),
    );
  }, [scheduler, currentPou, project.tags, simulationCycle]);

  const handleEditorDidMount: OnMount = (editor, monaco) => {
    editorRef.current = editor;
    monacoRef.current = monaco;

    if (!monaco.languages.getLanguages().some((lang) => lang.id === "iecst")) {
      monaco.languages.register({ id: "iecst" });
      monaco.languages.setLanguageConfiguration("iecst", {
        comments: { blockComment: ["(*", "*)"], lineComment: "//" },
        brackets: [
          ["(", ")"],
          ["[", "]"],
        ],
        autoClosingPairs: [
          { open: "(", close: ")" },
          { open: "[", close: "]" },
          { open: "'", close: "'" },
        ],
      });
      monaco.languages.setMonarchTokensProvider("iecst", {
        ignoreCase: true,
        keywords: [...ST_KEYWORDS],
        typeKeywords: [...ST_TYPES],
        tokenizer: {
          root: [
            [/\(\*/, "comment", "@comment"],
            [/\/\/.*$/, "comment"],
            [/T#[0-9a-z_.]+/i, "number"],
            [
              /[a-zA-Z_]\w*/,
              {
                cases: {
                  "@keywords": "keyword",
                  "@typeKeywords": "type",
                  "@default": "identifier",
                },
              },
            ],
            [/[0-9]+(\.[0-9]+)?/, "number"],
            [/'([^'\\]|\\.)*'/, "string"],
          ],
          comment: [
            [/\*\)/, "comment", "@pop"],
            [/./, "comment"],
          ],
        },
      });
    }

    if (!completionProvider) {
      const kindOf = (k: StCompletionKind) => {
        const K = monaco.languages.CompletionItemKind;
        switch (k) {
          case "keyword":
            return K.Keyword;
          case "type":
            return K.TypeParameter;
          case "variable":
            return K.Variable;
          case "tag":
            return K.Field;
          case "functionBlock":
            return K.Class;
          case "function":
            return K.Function;
          default:
            return K.Module;
        }
      };
      completionProvider = monaco.languages.registerCompletionItemProvider("iecst", {
        triggerCharacters: ["."],
        provideCompletionItems: (model, position) => {
          const word = model.getWordUntilPosition(position);
          const range = {
            startLineNumber: position.lineNumber,
            endLineNumber: position.lineNumber,
            startColumn: word.startColumn,
            endColumn: word.endColumn,
          };
          const before = model.getLineContent(position.lineNumber).slice(0, word.startColumn - 1);
          const dot = /([A-Za-z_]\w*)\.$/.exec(before);
          const items = completionSource.get(model.getValue(), dot?.[1]);
          return {
            suggestions: items.map((it) => ({
              label: it.label,
              kind: kindOf(it.kind),
              detail: it.detail,
              insertText: it.insertText,
              insertTextRules: it.isSnippet
                ? monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet
                : undefined,
              range,
            })),
          };
        },
      });
    }
  };

  const errorCount = diagnostics.filter((d) => d.severity === "ERROR").length;
  const warningCount = diagnostics.filter((d) => d.severity === "WARNING").length;

  const goTo = (line: number, column = 1) => {
    const ed = editorRef.current;
    if (!ed) return;
    ed.revealLineInCenter(line);
    ed.setPosition({ lineNumber: line, column });
    ed.focus();
  };

  if (!currentPou) {
    return (
      <div className="h-full flex items-center justify-center text-zinc-500 text-sm p-6">
        POU não encontrada.
      </div>
    );
  }

  const panelBtn = (id: "vars" | "monitor", label: string, icon: React.ReactNode) => (
    <button
      type="button"
      onClick={() => setSidePanel((p) => (p === id ? "none" : id))}
      aria-pressed={sidePanel === id}
      className={`flex items-center gap-1.5 h-8 px-2.5 rounded text-xs border ${
        sidePanel === id
          ? "bg-zinc-700 border-zinc-600 text-zinc-100"
          : "bg-zinc-800 border-zinc-700 text-zinc-300 hover:bg-zinc-700"
      }`}
    >
      {icon}
      <span className="hidden sm:inline">{label}</span>
    </button>
  );

  return (
    <div className="flex flex-col h-full min-h-0 bg-[#18181b] text-zinc-200">
      <div className="flex flex-wrap items-center justify-between gap-2 px-2 sm:px-4 py-1.5 border-b border-zinc-800 bg-[#121215]">
        <div className="flex items-center gap-2 min-w-0">
          <Code className="w-5 h-5 text-indigo-400 shrink-0" />
          <span className="font-semibold text-sm text-zinc-100 truncate">{currentPou.name}</span>
          <span className="text-[10px] px-1.5 py-0.5 rounded bg-zinc-800 text-zinc-400 font-mono shrink-0">
            ST
          </span>
          <span className="flex items-center gap-1 text-xs font-mono shrink-0">
            {errorCount === 0 && warningCount === 0 ? (
              <span className="flex items-center gap-1 text-emerald-400">
                <CheckCircle className="w-4 h-4" /> Sem erros
              </span>
            ) : (
              <span
                className={`flex items-center gap-1 ${errorCount ? "text-rose-400" : "text-amber-400"}`}
              >
                <WarningCircle className="w-4 h-4" />
                {errorCount} erro(s), {warningCount} aviso(s)
              </span>
            )}
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          {panelBtn("vars", `Variáveis (${vars.length})`, <Table className="w-4 h-4" />)}
          {panelBtn(
            "monitor",
            "Monitorar",
            <Pulse className={`w-4 h-4 ${isSimulating ? "text-emerald-400" : ""}`} />,
          )}
          <button
            type="button"
            onClick={() => compileProject()}
            disabled={isCompiling}
            className="flex items-center gap-1.5 h-8 px-3 rounded text-xs font-medium bg-indigo-600 hover:bg-indigo-500 text-white disabled:opacity-50"
          >
            {isCompiling ? (
              <ArrowClockwise className="w-4 h-4 animate-spin" />
            ) : (
              <Play className="w-4 h-4" weight="fill" />
            )}
            Compilar
          </button>
        </div>
      </div>

      <div className="flex-1 min-h-0 flex flex-col md:flex-row">
        <div className="flex-1 min-h-[12rem] relative">
          <Editor
            height="100%"
            language="iecst"
            theme="vs-dark"
            path={`iec-studio-${currentPou.id}.st`}
            value={source}
            onChange={(value) => updatePouSourceST(pouId, value ?? "")}
            onMount={handleEditorDidMount}
            options={{
              fontFamily: "JetBrains Mono, Menlo, monospace",
              fontSize: 13,
              lineNumbers: "on",
              minimap: {
                enabled: typeof window !== "undefined" && window.innerWidth >= 1024,
                scale: 0.75,
              },
              scrollBeyondLastLine: false,
              automaticLayout: true,
              tabSize: 4,
              quickSuggestions: true,
              suggestOnTriggerCharacters: true,
            }}
          />
        </div>

        {sidePanel !== "none" && (
          <aside
            className="md:w-72 max-h-56 md:max-h-none shrink-0 border-t md:border-t-0 md:border-l border-zinc-800 bg-[#141417] overflow-auto text-xs"
            data-testid={sidePanel === "vars" ? "st-vars-panel" : "st-monitor-panel"}
          >
            {sidePanel === "vars" ? (
              vars.length === 0 ? (
                <p className="p-3 text-zinc-500">
                  Nenhuma variável declarada. Declare entre VAR e END_VAR, por exemplo:{" "}
                  <code className="font-mono text-zinc-300">Partida : BOOL;</code>
                </p>
              ) : (
                <table className="w-full font-mono">
                  <thead className="text-zinc-500 sticky top-0 bg-[#141417]">
                    <tr>
                      <th className="text-left p-1.5">Nome</th>
                      <th className="text-left p-1.5">Tipo</th>
                      <th className="text-left p-1.5">Inicial</th>
                    </tr>
                  </thead>
                  <tbody>
                    {vars.map((v) => (
                      <tr
                        key={`${v.name}-${v.line}`}
                        className="border-t border-zinc-800 hover:bg-zinc-800/60 cursor-pointer"
                        onClick={() => goTo(v.line)}
                        title={`${v.section} · linha ${v.line}`}
                      >
                        <td className="p-1.5 text-zinc-200">{v.name}</td>
                        <td className="p-1.5 text-cyan-300">{v.dataType}</td>
                        <td className="p-1.5 text-zinc-400">{v.initialValue ?? "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )
            ) : !scheduler ? (
              <p className="p-3 text-zinc-500">
                Compile o projeto e inicie a simulação para ver os valores ao vivo.
              </p>
            ) : monitor.length === 0 ? (
              <p className="p-3 text-zinc-500">Esta POU não tem variáveis para monitorar.</p>
            ) : (
              <table className="w-full font-mono">
                <thead className="text-zinc-500 sticky top-0 bg-[#141417]">
                  <tr>
                    <th className="text-left p-1.5">Variável</th>
                    <th className="text-right p-1.5">
                      Valor {isSimulating ? "(simulação)" : "(parada)"}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {monitor.map((m) => (
                    <tr key={m.name} className="border-t border-zinc-800">
                      <td className="p-1.5 text-zinc-300">{m.name}</td>
                      <td
                        className={`p-1.5 text-right ${
                          m.value === true
                            ? "text-emerald-400"
                            : m.value === false
                              ? "text-zinc-500"
                              : "text-amber-300"
                        }`}
                      >
                        {formatValue(m.value)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </aside>
        )}
      </div>

      {diagnostics.length > 0 && (
        <div className="max-h-28 shrink-0 border-t border-zinc-800 bg-[#141417] p-1.5 font-mono text-xs overflow-y-auto space-y-1">
          {diagnostics.map((d, idx) => (
            <button
              type="button"
              key={`${d.line}-${d.column}-${idx}`}
              onClick={() => goTo(d.line, d.column)}
              className={`w-full text-left flex items-start gap-2 p-1 rounded ${
                d.severity === "ERROR"
                  ? "bg-rose-950/40 text-rose-300 border border-rose-900/50"
                  : "bg-amber-950/40 text-amber-300 border border-amber-900/50"
              }`}
            >
              <span className="font-bold text-[10px] px-1 py-0.5 rounded bg-black/40 shrink-0">
                {d.severity === "ERROR" ? "Erro" : "Aviso"}
              </span>
              <span className="text-zinc-400 shrink-0">L{d.line}</span>
              <span className="flex-1">{d.message}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
};
