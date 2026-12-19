/**
 * Aba Variáveis do editor CLP: tabela de variáveis globais com busca,
 * verificação ao vivo (nome IEC, endereço duplicado/inválido, tipo × endereço,
 * fora do hardware), edição em linha, endereçamento automático pelo USO e
 * importação/exportação CSV.
 */
import { useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import {
  ArrowsClockwise,
  DownloadSimple,
  FloppyDisk,
  MagnifyingGlass,
  Plus,
  Table,
  Trash,
  UploadSimple,
  WarningCircle,
  X,
  XCircle,
} from "@phosphor-icons/react";
import { genPlcId, usePlcStore } from "@/lib/plc/store";
import { ADDRESS_TYPES, type PlcVariable, type VariableUsage } from "@/lib/plc/types";
import { autoAssignAddresses, effectiveUsage } from "@/lib/plc/io-addressing";
import {
  parseInitialValue,
  usageLabel,
  validateVariables,
  type PlcIssue,
} from "@/lib/plc/validation";
import {
  MAX_CSV_BYTES,
  mergeImportedVariables,
  parseVariablesCsv,
  variablesToCsv,
} from "@/lib/plc/variables-csv";

interface Draft {
  id: string | null;
  name: string;
  address: string;
  type: PlcVariable["type"];
  usage: VariableUsage | "";
  initial: string;
  retentive: boolean;
  comment: string;
}

const EMPTY_DRAFT: Draft = {
  id: null,
  name: "",
  address: "",
  type: "BOOL",
  usage: "",
  initial: "",
  retentive: false,
  comment: "",
};

const INPUT =
  "h-8 px-2 rounded border border-border bg-input text-[12px] font-mono outline-none focus:border-primary";

function downloadText(text: string, filename: string, mime: string) {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export function PlcVariablesTab() {
  const project = usePlcStore((s) => s.project);
  const selection = usePlcStore((s) => s.selection);
  const select = usePlcStore((s) => s.select);
  const recordUndo = usePlcStore((s) => s.recordUndo);
  const addVariable = usePlcStore((s) => s.addVariable);
  const updateVariable = usePlcStore((s) => s.updateVariable);
  const removeVariable = usePlcStore((s) => s.removeVariable);
  const setVariables = usePlcStore((s) => s.setVariables);

  const [query, setQuery] = useState("");
  const [onlyIssues, setOnlyIssues] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [draftError, setDraftError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const issues = useMemo(() => validateVariables(project), [project]);
  const issuesByVar = useMemo(() => {
    const m = new Map<string, PlcIssue[]>();
    for (const i of issues) {
      if (i.target.kind !== "variable") continue;
      m.set(i.target.id, [...(m.get(i.target.id) ?? []), i]);
    }
    return m;
  }, [issues]);

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return project.variables.filter((v) => {
      if (onlyIssues && !issuesByVar.has(v.id)) return false;
      if (!q) return true;
      return [v.name, v.address, v.type, v.comment].join(" ").toLowerCase().includes(q);
    });
  }, [project.variables, query, onlyIssues, issuesByVar]);

  const startEdit = (v: PlcVariable) => {
    select({ kind: "variable", id: v.id });
    setDraftError(null);
    setDraft({
      id: v.id,
      name: v.name,
      address: v.address ?? "",
      type: v.type,
      usage: v.usage ?? "",
      initial:
        v.initialValue === undefined || v.initialValue === null ? "" : String(v.initialValue),
      retentive: v.retentive,
      comment: v.comment ?? "",
    });
  };

  const saveDraft = () => {
    if (!draft) return;
    const name = draft.name.trim();
    if (!name) {
      setDraftError("Informe o nome da variável.");
      return;
    }
    const init = parseInitialValue(draft.type, draft.initial);
    if (!init.ok) {
      setDraftError(`Valor inicial: ${init.message}.`);
      return;
    }
    const data: Omit<PlcVariable, "id"> = {
      name,
      address: draft.address.trim().toUpperCase(),
      type: draft.type,
      initialValue: init.value,
      retentive: draft.retentive,
      comment: draft.comment.trim(),
      ...(draft.usage ? { usage: draft.usage } : {}),
    };
    recordUndo();
    if (draft.id) {
      // `usage` ausente precisa ser removido explicitamente.
      updateVariable(draft.id, { ...data, usage: draft.usage || undefined });
    } else {
      const id = genPlcId("var");
      addVariable({ id, ...data });
      select({ kind: "variable", id });
    }
    setDraft(null);
    setDraftError(null);
  };

  const handleAuto = () => {
    const res = autoAssignAddresses(project);
    const n = Object.keys(res.assigned).length;
    if (n > 0) {
      recordUndo();
      setVariables(
        project.variables.map((v) =>
          res.assigned[v.id] ? { ...v, address: res.assigned[v.id] } : v,
        ),
      );
    }
    if (n === 0 && res.pending.length === 0) {
      toast.info("Nenhuma variável sem endereço.");
      return;
    }
    if (n > 0) toast.success(`${n} variável(is) endereçada(s).`);
    if (res.pending.length > 0) {
      toast.warning(
        `${res.pending.length} pendente(s): ${res.pending
          .slice(0, 4)
          .map((p) => `${p.name} (${p.reason})`)
          .join("; ")}${res.pending.length > 4 ? "…" : ""}`,
        { duration: 8000 },
      );
    }
  };

  const handleImport = async (file: File) => {
    if (file.size > MAX_CSV_BYTES) {
      toast.error("Arquivo maior que 1 MB.");
      return;
    }
    const text = await file.text();
    const res = parseVariablesCsv(text);
    if (res.rows.length === 0) {
      toast.error(res.errors[0] ?? "Nenhuma linha válida no arquivo.");
      return;
    }
    recordUndo();
    const merged = mergeImportedVariables(project.variables, res.rows, () => genPlcId("var"));
    setVariables(merged.variables);
    toast.success(`Importação: ${merged.created} criada(s), ${merged.updated} atualizada(s).`);
    if (res.errors.length > 0) {
      toast.warning(
        `${res.errors.length} linha(s) ignorada(s): ${res.errors.slice(0, 3).join(" ")}`,
        { duration: 10000 },
      );
    }
  };

  const errCount = issues.filter((i) => i.level === "error").length;
  const warnCount = issues.length - errCount;

  const form = draft && (
    <div className="space-y-2 p-2" data-testid="plc-var-form">
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2">
        <label className="col-span-2 flex flex-col gap-0.5 text-[10px] text-muted-foreground">
          Nome
          <input
            autoFocus
            aria-label="Nome da variável"
            className={INPUT}
            value={draft.name}
            maxLength={128}
            onChange={(e) => setDraft({ ...draft, name: e.target.value })}
          />
        </label>
        <label className="flex flex-col gap-0.5 text-[10px] text-muted-foreground">
          Tipo
          <select
            aria-label="Tipo"
            className={INPUT}
            value={draft.type}
            onChange={(e) => setDraft({ ...draft, type: e.target.value as PlcVariable["type"] })}
          >
            {ADDRESS_TYPES.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-0.5 text-[10px] text-muted-foreground">
          Uso
          <select
            aria-label="Uso"
            className={INPUT}
            value={draft.usage}
            onChange={(e) => setDraft({ ...draft, usage: e.target.value as Draft["usage"] })}
          >
            <option value="">—</option>
            <option value="input">Entrada</option>
            <option value="output">Saída</option>
            <option value="memory">Memória</option>
          </select>
        </label>
        <label className="flex flex-col gap-0.5 text-[10px] text-muted-foreground">
          Endereço
          <input
            aria-label="Endereço"
            placeholder="%I0.0"
            className={INPUT}
            value={draft.address}
            maxLength={32}
            onChange={(e) => setDraft({ ...draft, address: e.target.value })}
          />
        </label>
        <label className="flex flex-col gap-0.5 text-[10px] text-muted-foreground">
          Valor inicial
          <input
            aria-label="Valor inicial"
            className={INPUT}
            value={draft.initial}
            maxLength={254}
            onChange={(e) => setDraft({ ...draft, initial: e.target.value })}
          />
        </label>
        <label className="col-span-2 flex flex-col gap-0.5 text-[10px] text-muted-foreground">
          Comentário
          <input
            aria-label="Comentário"
            className={INPUT}
            value={draft.comment}
            maxLength={500}
            onChange={(e) => setDraft({ ...draft, comment: e.target.value })}
          />
        </label>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <label className="min-h-8 inline-flex items-center gap-1.5 text-[11px]">
          <input
            type="checkbox"
            className="h-4 w-4 accent-primary"
            checked={draft.retentive}
            onChange={(e) => setDraft({ ...draft, retentive: e.target.checked })}
          />
          Retentiva
        </label>
        {draftError && <span className="text-[11px] text-destructive">{draftError}</span>}
        <span className="ml-auto flex gap-2">
          <button
            type="button"
            onClick={() => {
              setDraft(null);
              setDraftError(null);
            }}
            className="min-h-8 px-3 inline-flex items-center gap-1 rounded border border-border text-[11px] hover:bg-accent"
          >
            <X className="h-3.5 w-3.5" /> Cancelar
          </button>
          <button
            type="submit"
            className="min-h-8 px-3 inline-flex items-center gap-1 rounded border border-primary/40 bg-primary/15 text-primary text-[11px] hover:bg-primary/25"
          >
            <FloppyDisk className="h-3.5 w-3.5" /> Salvar
          </button>
        </span>
      </div>
      <p className="text-[10px] text-muted-foreground">
        Endereço vazio = variável simbólica. Com o uso definido, “Auto endereçar” escolhe o próximo
        canal livre do hardware.
      </p>
    </div>
  );

  const wrappedForm = draft && (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        saveDraft();
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          setDraft(null);
          setDraftError(null);
        }
      }}
    >
      {form}
    </form>
  );

  return (
    <div
      className="rounded-md border border-border glass overflow-hidden"
      data-testid="plc-variables"
    >
      <div className="flex flex-wrap items-center gap-2 px-3 py-2 border-b border-border">
        <span className="text-[10px] font-mono font-bold uppercase text-muted-foreground flex items-center gap-1.5">
          <Table className="h-3.5 w-3.5 text-primary" /> Variáveis globais (
          {project.variables.length})
        </span>
        {issues.length > 0 && (
          <button
            type="button"
            onClick={() => setOnlyIssues((x) => !x)}
            className={`min-h-8 px-2 rounded text-[11px] ${
              onlyIssues
                ? "bg-destructive/15 text-destructive"
                : "text-muted-foreground hover:bg-accent"
            }`}
          >
            {errCount} erro(s) · {warnCount} aviso(s){onlyIssues ? " — mostrando só eles" : ""}
          </button>
        )}
        <div className="relative ml-auto w-full sm:w-56">
          <MagnifyingGlass className="absolute left-2 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
          <input
            aria-label="Buscar variável"
            placeholder="Buscar nome, endereço…"
            className={`${INPUT} w-full pl-7`}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        <div className="flex flex-wrap items-center gap-1">
          <button
            type="button"
            onClick={handleAuto}
            title="Preenche o endereço das variáveis com uso definido e sem endereço"
            className="min-h-8 px-2 inline-flex items-center gap-1 rounded text-[11px] text-muted-foreground hover:text-foreground hover:bg-accent"
          >
            <ArrowsClockwise className="h-3.5 w-3.5" /> Auto endereçar
          </button>
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            className="min-h-8 px-2 inline-flex items-center gap-1 rounded text-[11px] text-muted-foreground hover:text-foreground hover:bg-accent"
          >
            <UploadSimple className="h-3.5 w-3.5" /> Importar CSV
          </button>
          <input
            ref={fileRef}
            type="file"
            accept=".csv,text/csv"
            className="hidden"
            data-testid="plc-csv-input"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              if (f) void handleImport(f);
            }}
          />
          <button
            type="button"
            disabled={project.variables.length === 0}
            onClick={() =>
              downloadText(
                variablesToCsv(project.variables),
                "variaveis-clp.csv",
                "text/csv;charset=utf-8",
              )
            }
            className="min-h-8 px-2 inline-flex items-center gap-1 rounded text-[11px] text-muted-foreground hover:text-foreground hover:bg-accent disabled:opacity-40"
          >
            <DownloadSimple className="h-3.5 w-3.5" /> Exportar CSV
          </button>
          <button
            type="button"
            data-testid="plc-new-variable"
            onClick={() => {
              setDraftError(null);
              setDraft({ ...EMPTY_DRAFT });
            }}
            className="min-h-8 px-2 inline-flex items-center gap-1 rounded text-[11px] text-primary hover:bg-primary/10"
          >
            <Plus className="h-3.5 w-3.5" /> Nova variável
          </button>
        </div>
      </div>

      {draft && draft.id === null && (
        <div className="border-b border-border bg-primary/5">{wrappedForm}</div>
      )}

      {project.variables.length === 0 && !draft ? (
        <div className="py-10 text-center text-[11px] text-muted-foreground">
          Nenhuma variável. Crie uma ou importe um CSV (colunas: nome;endereco;tipo;uso;
          valor_inicial;retentivo;comentario).
        </div>
      ) : (
        <>
          {/* Tabela (tablet/desktop) */}
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-[11px] font-mono">
              <thead className="bg-card/40 text-muted-foreground text-[10px]">
                <tr>
                  <th className="w-6" />
                  <th className="text-left px-2 py-2">Nome</th>
                  <th className="text-left px-2 py-2">Endereço</th>
                  <th className="text-left px-2 py-2">Tipo</th>
                  <th className="text-left px-2 py-2">Uso</th>
                  <th className="text-left px-2 py-2">Valor inicial</th>
                  <th className="text-left px-2 py-2">Ret.</th>
                  <th className="text-left px-2 py-2">Comentário</th>
                  <th className="w-10" />
                </tr>
              </thead>
              <tbody className="divide-y divide-border/40">
                {rows.map((v) =>
                  draft?.id === v.id ? (
                    <tr key={v.id} className="bg-primary/5">
                      <td colSpan={9}>{wrappedForm}</td>
                    </tr>
                  ) : (
                    <tr
                      key={v.id}
                      data-testid="plc-var-row"
                      className={`cursor-pointer ${
                        selection?.kind === "variable" && selection.id === v.id
                          ? "bg-primary/10"
                          : "hover:bg-accent/10"
                      }`}
                      onClick={() => startEdit(v)}
                    >
                      <td className="pl-2">
                        <IssueIcon list={issuesByVar.get(v.id)} />
                      </td>
                      <td className="px-2 py-1.5 text-foreground">
                        {v.name || <span className="text-muted-foreground italic">sem nome</span>}
                      </td>
                      <td className="px-2 py-1.5 text-muted-foreground">{v.address || "—"}</td>
                      <td className="px-2 py-1.5">{v.type}</td>
                      <td className="px-2 py-1.5 text-muted-foreground">
                        <UsageText v={v} />
                      </td>
                      <td className="px-2 py-1.5 text-primary">
                        {v.initialValue === undefined || v.initialValue === null
                          ? "—"
                          : String(v.initialValue)}
                      </td>
                      <td className="px-2 py-1.5">{v.retentive ? "R" : "—"}</td>
                      <td className="px-2 py-1.5 text-muted-foreground text-[10px] max-w-[220px] truncate">
                        {v.comment}
                      </td>
                      <td className="px-1">
                        <button
                          type="button"
                          aria-label={`Excluir ${v.name}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            recordUndo();
                            removeVariable(v.id);
                          }}
                          className="h-8 w-8 inline-flex items-center justify-center rounded text-muted-foreground hover:text-destructive hover:bg-destructive/10"
                        >
                          <Trash className="h-3.5 w-3.5" />
                        </button>
                      </td>
                    </tr>
                  ),
                )}
              </tbody>
            </table>
          </div>

          {/* Cartões (celular) */}
          <div className="md:hidden divide-y divide-border/40">
            {rows.map((v) =>
              draft?.id === v.id ? (
                <div key={v.id} className="bg-primary/5">
                  {wrappedForm}
                </div>
              ) : (
                <div
                  key={v.id}
                  className="flex items-center gap-2 px-3 py-2"
                  data-testid="plc-var-card"
                >
                  <button
                    type="button"
                    onClick={() => startEdit(v)}
                    className="min-h-10 flex min-w-0 flex-1 items-center gap-2 text-left"
                  >
                    <IssueIcon list={issuesByVar.get(v.id)} />
                    <span className="min-w-0">
                      <span className="block truncate font-mono text-[12px] text-foreground">
                        {v.name || "sem nome"}
                      </span>
                      <span className="block truncate text-[10px] text-muted-foreground font-mono">
                        {v.address || "—"} · {v.type}
                        {v.comment ? ` · ${v.comment}` : ""}
                      </span>
                    </span>
                  </button>
                  <button
                    type="button"
                    aria-label={`Excluir ${v.name}`}
                    onClick={() => {
                      recordUndo();
                      removeVariable(v.id);
                    }}
                    className="h-9 w-9 inline-flex items-center justify-center rounded text-muted-foreground hover:text-destructive"
                  >
                    <Trash className="h-4 w-4" />
                  </button>
                </div>
              ),
            )}
          </div>
          {rows.length === 0 && (
            <div className="py-6 text-center text-[11px] text-muted-foreground">
              Nenhuma variável corresponde ao filtro.
            </div>
          )}
        </>
      )}
    </div>
  );
}

function UsageText({ v }: { v: PlcVariable }) {
  const u = effectiveUsage(v);
  return <>{u ? usageLabel(u) : "—"}</>;
}

function IssueIcon({ list }: { list?: PlcIssue[] }) {
  if (!list || list.length === 0) return <span className="inline-block w-3.5" />;
  const err = list.some((i) => i.level === "error");
  const title = list.map((i) => i.message).join("\n");
  return err ? (
    <XCircle className="h-3.5 w-3.5 shrink-0 text-destructive" aria-label={title}>
      <title>{title}</title>
    </XCircle>
  ) : (
    <WarningCircle className="h-3.5 w-3.5 shrink-0 text-amber-500" aria-label={title}>
      <title>{title}</title>
    </WarningCircle>
  );
}
