import { useEffect, useState, useCallback, useRef, memo } from "react";
import type { editor, languages, Position, IDisposable } from "monaco-editor";
import type { BeforeMount, OnMount, Monaco } from "@monaco-editor/react";
import { LazyKonvaCanvas as KonvaCanvas, LazyMonacoEditor as Editor } from "./lazy";
import { useProjectStore } from "@/lib/project-store";
import { useEditorStore } from "@/lib/editor/store";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { ScriptSandbox, type SandboxResult } from "@/lib/simulation/script-sandbox";
import { BindTagDialog } from "@/components/scada/bind-tag-dialog";
import { pushNotification } from "@/lib/notification-service";
import { useScadaStore } from "@/lib/scada/scada-store";
import {
  Play,
  Pause,
  Terminal,
  Warning,
  CodeBlock,
  Bell,
  CheckCircle,
  ArrowsClockwise,
  Tag as TagIcon,
  ShieldCheck,
  SquaresFour,
  Trash,
  X,
} from "@phosphor-icons/react";
import { WidgetPaletteList } from "@/components/editor/sidebars/editor-scada-sidebar";
import { widgetExpectedTagType } from "@/lib/hmi/widget-binding";

// Script inicial VAZIO: nenhuma tag nem processo é inventado. O usuário
// escreve a própria lógica com as tags do projeto.
const DEFAULT_SCRIPT = `// Script da tela HMI (executado em área isolada, só em simulação).
// Use as tags do SEU projeto pelo objeto "tags". Exemplo de formato:
//   if (tags["NOME_DA_SUA_TAG"] === true) { tags["OUTRA_TAG"] = 1; }
// Escreva sua lógica abaixo.
`;

const LIVE_PREVIEW_MAX_KEYS = 20;

/** Formata o snapshot de tags do live preview como JSON legível. Trunca por
 * NÚMERO DE CHAVES (não por slice de caracteres) para nunca cortar no meio
 * de uma string/valor e deixar o preview com aparência de JSON quebrado. */
function formatLivePreview(tags: Record<string, unknown>): string {
  const entries = Object.entries(tags);
  const shown = entries.slice(0, LIVE_PREVIEW_MAX_KEYS);
  const omitted = entries.length - shown.length;
  const json = JSON.stringify(Object.fromEntries(shown), null, 2);
  return omitted > 0 ? `${json}\n… (+${omitted} campo${omitted === 1 ? "" : "s"})` : json;
}

function getTagNames(): string[] {
  const projectTags = Object.keys(useProjectStore.getState().tags);
  const editorTags = Object.values(useEditorStore.getState().editorTags).map((t) => t.name);
  return [...new Set([...projectTags, ...editorTags])].sort();
}

// Componentes isolados e memoizados: o loop de execução roda a cada 100ms
// e atualiza scanDuration/scriptLogs a cada tick. Sem isolar essas partes,
// cada tick reconciliaria a árvore inteira do ScadaCanvas (incluindo o
// KonvaCanvas). Memoizados, só re-renderizam quando suas props mudam de
// verdade.
const AlarmBanner = memo(function AlarmBanner({
  message,
  onAcknowledge,
}: {
  message: string;
  onAcknowledge: () => void;
}) {
  return (
    <div className="absolute top-16 left-4 right-4 z-30 p-3 rounded-md border border-destructive bg-destructive/15 flex items-center justify-between shadow-md pointer-events-auto">
      <div className="flex items-center gap-2">
        <Bell className="h-4 w-4 text-destructive shrink-0" />
        <span className="font-mono text-[11px] font-bold text-destructive">
          ALARME ATIVO: {message}
        </span>
      </div>
      <Button
        size="sm"
        variant="destructive"
        onClick={onAcknowledge}
        className="h-6 px-2 text-[10px] font-bold uppercase tracking-wider cursor-pointer"
      >
        Reconhecer
      </Button>
    </div>
  );
});

const SelectedTagBadge = memo(function SelectedTagBadge({
  label,
  tagValue,
  onBind,
}: {
  label: string;
  tagValue: string;
  onBind: () => void;
}) {
  return (
    <div className="absolute top-16 right-4 z-30 flex items-center gap-2 rounded-md border border-border bg-card px-2 py-1.5 shadow-md">
      <TagIcon className="h-3 w-3 text-primary" />
      <span className="text-[10px] uppercase tracking-wider text-muted-foreground">{label}</span>
      <span className="font-mono text-[11px] text-foreground">{tagValue || "—"}</span>
      <Button
        size="sm"
        variant="outline"
        onClick={onBind}
        className="h-6 px-2 text-[10px] cursor-pointer"
      >
        Vincular
      </Button>
    </div>
  );
});

interface ScriptConsoleProps {
  logs: string[];
  error: string | null;
  running: boolean;
  livePreview: boolean;
  lastLiveResult: string | null;
  scanDuration: number;
}

/** Console de execução do sandbox: mostra TODOS os logs mantidos em estado
 * (até 50 — cap aplicado em applyResult para não crescer sem limite num
 * loop de 100ms), o snapshot de tags do live preview, e o erro/estado
 * atual. Nada aqui contorna o sandbox — só exibe o que ele já retorna. */
const ScriptConsole = memo(function ScriptConsole({
  logs,
  error,
  running,
  livePreview,
  lastLiveResult,
  scanDuration,
}: ScriptConsoleProps) {
  return (
    <div className="h-32 bg-card p-2 font-mono text-[10px] overflow-auto flex flex-col gap-1.5 scrollbar-thin">
      <div className="flex items-center gap-1.5 text-muted-foreground border-b border-border pb-1 mb-1">
        <Terminal className="h-3.5 w-3.5" />
        <span>LOGS E ERROS DE SCRIPT</span>
        <span className="ml-auto inline-flex items-center gap-1 text-[9px] text-primary/80">
          <ShieldCheck className="h-3 w-3" /> Worker sandbox
        </span>
        {running && <span className="text-[9px] text-muted-foreground">{scanDuration}ms/scan</span>}
        {livePreview && !running && (
          <span className="text-[9px] text-primary/70">Live Preview</span>
        )}
      </div>
      {logs.length > 0 && (
        <div className="border-b border-border/40 pb-1 mb-1 max-h-16 overflow-auto">
          {logs.map((l, i) => (
            <div key={i} className="text-foreground/70 leading-tight">
              › {l}
            </div>
          ))}
        </div>
      )}
      {error ? (
        <div className="text-destructive flex items-start gap-1">
          <Warning className="h-3.5 w-3.5 shrink-0 mt-0.5" />
          <span>Erro: {error}</span>
        </div>
      ) : running ? (
        <div className="text-success flex items-center gap-1">
          <CheckCircle className="h-3.5 w-3.5 animate-pulse" />
          <span>Script em execução... Ticks a 100ms</span>
        </div>
      ) : livePreview && lastLiveResult ? (
        <pre className="text-foreground/80 whitespace-pre-wrap leading-relaxed">
          {lastLiveResult}
        </pre>
      ) : livePreview && !error ? (
        <div className="text-success flex items-center gap-1">
          <CheckCircle className="h-3.5 w-3.5" />
          <span>Preview: sintaxe OK</span>
        </div>
      ) : (
        <div className="text-muted-foreground">
          Aguardando execução... Clique em "Executar" ou ative "Live".
        </div>
      )}
    </div>
  );
});

/** Chave do alarme levantado pelo script HMI (tag ALARM_ACTIVE). */
const HMI_SCRIPT_ALARM_KEY = "hmi-script";

export function ScadaCanvas() {
  const [script, setScript] = useState(DEFAULT_SCRIPT);
  const [running, setRunning] = useState(false);
  const [livePreview, setLivePreview] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastLiveResult, setLastLiveResult] = useState<string | null>(null);
  // Script aberto só em tela larga; em tablet/celular cobriria a tela inteira.
  const [editorOpen, setEditorOpen] = useState(
    () => typeof window === "undefined" || window.innerWidth >= 1600,
  );
  const [paletteOpen, setPaletteOpen] = useState(
    () => typeof window === "undefined" || window.innerWidth >= 768,
  );
  const [bindOpen, setBindOpen] = useState(false);
  const [scriptLogs, setScriptLogs] = useState<string[]>([]);
  const [scanDuration, setScanDuration] = useState(0);

  const editorRef = useRef<editor.IStandaloneCodeEditor | null>(null);
  const monacoRef = useRef<Monaco | null>(null);
  const completionDisposableRef = useRef<IDisposable | null>(null);
  const sandboxRef = useRef<ScriptSandbox | null>(null);
  const lastAlarmRef = useRef<string | null>(null);

  // Guarda contra setState após unmount: o tick do sandbox é assíncrono
  // (Worker), então uma resposta pode chegar depois que o componente já
  // desmontou (troca rápida de aba, por exemplo) — sem isso, cada setState
  // tardio segura uma referência a closures antigas até o GC alcançar,
  // além do warning de "setState on unmounted component".
  const isMountedRef = useRef(true);

  if (!sandboxRef.current) sandboxRef.current = new ScriptSandbox();
  // Dispose sandbox + Monaco resources on unmount to prevent memory leaks.
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      sandboxRef.current?.dispose();
      completionDisposableRef.current?.dispose();
      completionDisposableRef.current = null;
      editorRef.current?.dispose?.();
      editorRef.current = null;
      monacoRef.current = null;
    };
  }, []);

  const selectedId = useProjectStore((s) => s.selectedId);
  const selectedNode = useProjectStore((s) => s.nodes.find((n) => n.id === s.selectedId));
  const updateNodeParam = useProjectStore((s) => s.updateNodeParam);

  const tags = useProjectStore((s) => s.tags);
  const applyTick = useProjectStore((s) => s.applyTick);
  const pushLog = useProjectStore((s) => s.pushLog);

  const raiseExternalAlarm = useScadaStore((s) => s.raiseExternalAlarm);
  const clearExternalAlarm = useScadaStore((s) => s.clearExternalAlarm);
  const acknowledgeScadaAlarm = useScadaStore((s) => s.acknowledgeAlarm);
  // Lista única de alarmes: o banner mostra o alarme do script enquanto não reconhecido.
  const scriptAlarm = useScadaStore((s) =>
    s.alarms.find((a) => a.id === `ext:${HMI_SCRIPT_ALARM_KEY}` && a.state === "UNACK"),
  );

  const isAlarmActive = Boolean(scriptAlarm);
  const alarmMsg = scriptAlarm?.description ?? String(tags["ALARM_MSG"] || "Alarme do script HMI");

  // Register Monaco autocomplete provider
  const handleEditorBeforeMount = useCallback<BeforeMount>((monaco) => {
    monacoRef.current = monaco;
    // Re-register defensively: dispose previous provider before adding new one
    // to avoid duplicate completions when the editor is toggled on/off.
    completionDisposableRef.current?.dispose();
    completionDisposableRef.current = monaco.languages.registerCompletionItemProvider(
      "javascript",
      {
        triggerCharacters: ['"', "'", ".", "["],
        provideCompletionItems: (
          model: editor.ITextModel,
          position: Position,
        ): languages.ProviderResult<languages.CompletionList> => {
          const word = model.getWordUntilPosition(position);
          const range = {
            startLineNumber: position.lineNumber,
            endLineNumber: position.lineNumber,
            startColumn: word.startColumn,
            endColumn: word.endColumn,
          };

          const tagNames = getTagNames();
          const suggestions: languages.CompletionItem[] = tagNames.map((name) => ({
            label: name,
            kind: monaco.languages.CompletionItemKind.Variable,
            insertText: name,
            range,
            detail: "Tag do projeto",
          }));

          // Add common SCADA tag helpers
          suggestions.push(
            {
              label: "tags",
              kind: monaco.languages.CompletionItemKind.Module,
              insertText: "tags",
              range,
              detail: "Objeto de tags do projeto",
            },
            {
              label: "console.log",
              kind: monaco.languages.CompletionItemKind.Function,
              insertText: "console.log($1)",
              range,
              insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
              detail: "Log no console",
            },
            {
              label: "Math.round",
              kind: monaco.languages.CompletionItemKind.Function,
              insertText: "Math.round($1)",
              range,
              insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
              detail: "Arredondar número",
            },
            {
              label: "Math.min",
              kind: monaco.languages.CompletionItemKind.Function,
              insertText: "Math.min($1, $2)",
              range,
              insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
            },
            {
              label: "Math.max",
              kind: monaco.languages.CompletionItemKind.Function,
              insertText: "Math.max($1, $2)",
              range,
              insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
            },
          );

          // If typing inside tags["...", suggest tag names
          const textBefore = model.getValueInRange({
            startLineNumber: position.lineNumber,
            startColumn: 1,
            endLineNumber: position.lineNumber,
            endColumn: position.column,
          });
          const match = textBefore.match(/tags\s*\[\s*['"]?([^'"\]]*)$/);
          if (match) {
            const filter = (match[1] || "").toLowerCase();
            return {
              suggestions: tagNames
                .filter((n) => n.toLowerCase().includes(filter))
                .map((name) => ({
                  label: name,
                  kind: monaco.languages.CompletionItemKind.Variable,
                  insertText: name,
                  range,
                  detail: "Tag do projeto",
                })),
            };
          }

          return { suggestions };
        },
      },
    );
  }, []);

  const handleEditorMount = useCallback<OnMount>((ed) => {
    editorRef.current = ed;
  }, []);

  // Apply a sandbox tick result to project + editor stores
  const applyResult = useCallback(
    (result: SandboxResult) => {
      if (!isMountedRef.current) return;
      setScanDuration(Math.round(result.durationMs * 10) / 10);
      if (result.logs.length) {
        setScriptLogs((prev) => [...result.logs, ...prev].slice(0, 50));
      }
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setError(null);
      const nextTags = result.tags as Record<string, string | number | boolean>;
      applyTick({ tags: nextTags, source: "SIMULATION" });

      // Fire alarm log/notification on rising edge
      const wasAlarmActive = tags["ALARM_ACTIVE"] === true;
      const isNowActive = nextTags["ALARM_ACTIVE"] === true;
      const msg = String(nextTags["ALARM_MSG"] ?? "Alarme SCADA");
      if (isNowActive && (!wasAlarmActive || lastAlarmRef.current !== msg)) {
        lastAlarmRef.current = msg;
        pushLog({
          t: new Date().toLocaleTimeString(),
          tag: "ALARME SCADA",
          msg,
          lvl: "err",
          channel: "Alarmes",
        });
        void pushNotification("alarm", "Alarme SCADA", msg, { source: "scada-script" });
        raiseExternalAlarm({
          key: HMI_SCRIPT_ALARM_KEY,
          tag: "ALARM_ACTIVE",
          description: msg,
          priority: "HIGH",
          source: "SIMULATION",
          value: true,
        });
      }
      if (!isNowActive && wasAlarmActive) {
        lastAlarmRef.current = null;
        clearExternalAlarm(HMI_SCRIPT_ALARM_KEY);
      }

      // Mirror to editor tags (Watch table cross-module)
      const editorState = useEditorStore.getState();
      Object.entries(nextTags).forEach(([name, value]) => {
        const typedValue = value as string | number | boolean;
        const existing = Object.values(editorState.editorTags).find((t) => t.name === name);
        if (existing) {
          editorState.setTagValue(existing.id, typedValue);
        } else {
          const type =
            typeof typedValue === "boolean"
              ? "BOOL"
              : typeof typedValue === "number"
                ? "REAL"
                : "STRING";
          editorState.upsertTag({
            id: `tag-${name}`,
            name,
            type,
            value: typedValue,
            forced: false,
          });
        }
      });
    },
    [applyTick, pushLog, tags, raiseExternalAlarm, clearExternalAlarm],
  );

  // Live preview: debounced execute on script change
  useEffect(() => {
    if (!livePreview || running) return;
    const timer = setTimeout(async () => {
      const result = await sandboxRef.current?.run(script, tags as Record<string, unknown>);
      if (!result || !isMountedRef.current) return;
      if (result.ok) {
        setError(null);
        setLastLiveResult(formatLivePreview(result.tags));
      } else {
        setError(result.error);
        setLastLiveResult(null);
      }
    }, 600);
    return () => clearTimeout(timer);
  }, [script, tags, livePreview, running]);

  // Sandboxed execution loop @ 100ms
  useEffect(() => {
    if (!running) return;
    const interval = setInterval(async () => {
      const result = await sandboxRef.current?.run(
        script,
        useProjectStore.getState().tags as Record<string, unknown>,
      );
      if (result && isMountedRef.current) applyResult(result);
    }, 100);
    return () => clearInterval(interval);
  }, [running, script, applyResult]);

  // ISA-18.2: reconhecer NÃO apaga a condição (antes zerava ALARM_ACTIVE).
  const acknowledgeAlarm = () => {
    acknowledgeScadaAlarm(`ext:${HMI_SCRIPT_ALARM_KEY}`, "OPERADOR");
    pushLog({
      t: new Date().toLocaleTimeString(),
      tag: "ALARME SCADA",
      msg: "Alarme reconhecido pelo operador.",
      lvl: "ok",
      channel: "Alarmes",
    });
  };

  const expectedType = selectedNode ? widgetExpectedTagType(selectedNode.kind) : "ANY";

  return (
    <div className="flex h-full w-full overflow-hidden select-none relative">
      {/* PALETA DE WIDGETS: coluna no desktop, gaveta sobre a tela no celular */}
      {paletteOpen && (
        <div
          className="absolute inset-y-0 left-0 z-40 w-[min(240px,85vw)] border-r border-border bg-panel shadow-xl md:static md:z-auto md:w-[220px] md:shadow-none flex flex-col"
          data-testid="hmi-widget-panel"
        >
          <div className="flex items-center justify-between border-b border-border px-2 py-1.5">
            <span className="text-[11px] font-mono uppercase tracking-wider text-muted-foreground">
              Biblioteca
            </span>
            <button
              type="button"
              onClick={() => setPaletteOpen(false)}
              className="h-8 w-8 grid place-items-center rounded hover:bg-accent text-muted-foreground"
              aria-label="Fechar biblioteca de widgets"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <WidgetPaletteList
            className="flex-1"
            onInserted={(nodeId) => {
              const node = useProjectStore.getState().nodes.find((n) => n.id === nodeId);
              // Vínculo guiado: widget que usa tag já abre a escolha da tag.
              if (node && widgetExpectedTagType(node.kind) !== "NONE") setBindOpen(true);
              if (typeof window !== "undefined" && window.innerWidth < 768) setPaletteOpen(false);
            }}
          />
        </div>
      )}

      {/* AREA DO CANVAS */}
      <div className="flex-1 min-w-0 relative flex flex-col">
        <div className="shrink-0 flex items-center gap-1.5 border-b border-border bg-card/30 px-2 py-1">
          <Button
            size="sm"
            variant={paletteOpen ? "secondary" : "outline"}
            onClick={() => setPaletteOpen((o) => !o)}
            className="h-8 gap-1.5 text-[11px]"
            data-testid="hmi-toggle-palette"
          >
            <SquaresFour className="h-3.5 w-3.5" /> Widgets
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={!selectedNode}
            onClick={() => setBindOpen(true)}
            className="h-8 gap-1.5 text-[11px]"
            data-testid="hmi-bind-selected"
          >
            <TagIcon className="h-3.5 w-3.5" /> Vincular tag
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={!selectedNode}
            onClick={() => {
              if (!selectedNode) return;
              useProjectStore.getState().removeNode(selectedNode.id);
            }}
            className="h-8 gap-1.5 text-[11px]"
            aria-label="Excluir widget selecionado"
            data-testid="hmi-remove-selected"
          >
            <Trash className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Excluir</span>
          </Button>
          <Button
            size="sm"
            variant={editorOpen ? "secondary" : "outline"}
            onClick={() => setEditorOpen((o) => !o)}
            className="h-8 gap-1.5 text-[11px] ml-auto"
            data-testid="hmi-toggle-script"
          >
            <CodeBlock className="h-3.5 w-3.5" /> Script
          </Button>
        </div>

        {isAlarmActive && <AlarmBanner message={alarmMsg} onAcknowledge={acknowledgeAlarm} />}

        {selectedNode && (
          <SelectedTagBadge
            label={selectedNode.label}
            tagValue={String(selectedNode.params.tag ?? "")}
            onBind={() => setBindOpen(true)}
          />
        )}

        <div className="flex-1 min-h-0 relative">
          <KonvaCanvas variant="scada" />
        </div>
      </div>

      <BindTagDialog
        key={`${selectedId ?? "none"}-${bindOpen ? "open" : "closed"}`}
        open={bindOpen}
        onOpenChange={setBindOpen}
        currentTag={selectedNode ? String(selectedNode.params.tag ?? "") : ""}
        title={selectedNode ? `Vincular tag · ${selectedNode.label}` : "Vincular tag"}
        expectedType={expectedType === "NONE" ? "ANY" : expectedType}
        onConfirm={(tagName) => {
          if (selectedNode) updateNodeParam(selectedNode.id, "tag", tagName);
        }}
      />

      {/* SCRIPT: coluna no desktop largo, painel sobre a tela em telas menores */}
      {editorOpen && (
        <div
          className="absolute inset-0 z-40 flex flex-col bg-panel xl:static xl:z-auto xl:w-[400px] xl:shrink-0 xl:border-l xl:border-border"
          data-testid="hmi-script-panel"
        >
          <>
            {/* Header */}
            <div className="flex items-center justify-between border-b border-border bg-card/20 px-3 py-2">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setEditorOpen(false)}
                  className="h-8 w-8 grid place-items-center rounded hover:bg-accent text-muted-foreground xl:hidden"
                  aria-label="Fechar editor de script"
                >
                  <X className="h-4 w-4" />
                </button>
                <CodeBlock className="h-4 w-4 text-primary" />
                <span className="text-[11px] font-mono uppercase tracking-wider text-muted-foreground">
                  Scripting de Animação
                </span>
              </div>
              <div className="flex items-center gap-2">
                <div className="flex items-center gap-1.5">
                  <ArrowsClockwise
                    className={`h-3 w-3 ${livePreview ? "text-primary" : "text-muted-foreground"}`}
                  />
                  <Switch
                    id="live-preview"
                    checked={livePreview}
                    onCheckedChange={setLivePreview}
                    className="h-4 w-7"
                  />
                  <Label
                    htmlFor="live-preview"
                    className="text-[10px] text-muted-foreground cursor-pointer"
                  >
                    Live
                  </Label>
                </div>
                <Button
                  size="sm"
                  variant={running ? "destructive" : "default"}
                  onClick={() => setRunning((r) => !r)}
                  className="h-6 px-2 text-[10px] gap-1 cursor-pointer"
                >
                  {running ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
                  {running ? "Pausar" : "Executar"}
                </Button>
              </div>
            </div>

            {/* Editor Area */}
            <div className="flex-1 min-h-0 border-b border-border">
              <Editor
                height="100%"
                language="javascript"
                theme="vs-dark"
                value={script}
                onChange={(v) => setScript(v || "")}
                beforeMount={handleEditorBeforeMount}
                onMount={handleEditorMount}
                options={{
                  minimap: { enabled: false },
                  fontSize: 11,
                  fontFamily: "JetBrains Mono, monospace",
                  lineNumbers: "on",
                  scrollbar: { verticalScrollbarSize: 4, horizontalScrollbarSize: 4 },
                }}
              />
            </div>

            {/* Console and Errors footer */}
            <ScriptConsole
              logs={scriptLogs}
              error={error}
              running={running}
              livePreview={livePreview}
              lastLiveResult={lastLiveResult}
              scanDuration={scanDuration}
            />
          </>
        </div>
      )}
    </div>
  );
}
