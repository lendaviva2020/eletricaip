/**
 * Painel de propriedades do editor CLP (painel direito do workspace no modo
 * `plc`): mostra o item selecionado (módulo, variável ou bloco) com dados
 * reais do projeto, a referência cruzada e os achados da verificação. Sem
 * seleção, resume o projeto e lista os problemas (clicáveis).
 */
import { useMemo } from "react";
import { ArrowDown, ArrowUp, Trash, WarningCircle, XCircle } from "@phosphor-icons/react";
import { usePlcStore } from "@/lib/plc/store";
import { catalogDef } from "@/lib/plc/types";
import {
  computeRackIo,
  effectiveUsage,
  formatAddress,
  parseAddress,
} from "@/lib/plc/io-addressing";
import { freeChannels, usageLabel, validatePlcProject, type PlcIssue } from "@/lib/plc/validation";
import { variableUsages } from "@/lib/plc/cross-reference";

const CATEGORY_LABEL: Record<string, string> = {
  cpu: "CPU",
  di: "Entrada digital (DI)",
  do: "Saída digital (DO)",
  ai: "Entrada analógica (AI)",
  ao: "Saída analógica (AO)",
  comm: "Comunicação",
  power: "Fonte de alimentação",
};

export function PlcPropertyPanel() {
  const project = usePlcStore((s) => s.project);
  const selection = usePlcStore((s) => s.selection);
  const issues = useMemo(() => validatePlcProject(project), [project]);

  return (
    <div className="p-4 space-y-4 text-[12px]" data-testid="plc-property-panel">
      {selection?.kind === "module" ? (
        <ModuleProps id={selection.id} />
      ) : selection?.kind === "variable" ? (
        <VariableProps id={selection.id} issues={issues} />
      ) : selection?.kind === "block" ? (
        <BlockProps id={selection.id} issues={issues} />
      ) : (
        <ProjectSummary issues={issues} />
      )}
    </div>
  );
}

function Title({ children }: { children: React.ReactNode }) {
  return (
    <div className="text-[10px] uppercase tracking-[0.14em] text-muted-foreground mb-1.5">
      {children}
    </div>
  );
}

function Row({ k, v }: { k: string; v: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-3 py-0.5">
      <span className="text-muted-foreground">{k}</span>
      <span className="text-right font-mono text-foreground break-all">{v}</span>
    </div>
  );
}

export function IssueList({ issues, max = 30 }: { issues: PlcIssue[]; max?: number }) {
  const select = usePlcStore((s) => s.select);
  const setActiveTab = usePlcStore((s) => s.setActiveTab);
  if (issues.length === 0) {
    return <p className="text-success text-[11px]">Nenhum problema encontrado.</p>;
  }
  return (
    <ul className="space-y-1" data-testid="plc-issues">
      {issues.slice(0, max).map((iss, i) => {
        const target = iss.target;
        return (
          <li key={`${iss.code}-${i}`}>
            <button
              type="button"
              onClick={() => {
                if (target.kind === "variable") {
                  setActiveTab("variables");
                  select({ kind: "variable", id: target.id });
                } else if (target.kind === "block") {
                  setActiveTab("blocks");
                  select({ kind: "block", id: target.id });
                } else {
                  setActiveTab(iss.code.startsWith("BLOCK") ? "blocks" : "hardware");
                }
              }}
              className={`flex w-full min-h-8 items-start gap-1.5 rounded px-1.5 py-1 text-left text-[11px] hover:bg-accent/40 ${
                iss.level === "error" ? "text-destructive" : "text-amber-500"
              }`}
            >
              {iss.level === "error" ? (
                <XCircle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
              ) : (
                <WarningCircle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
              )}
              <span>{iss.message}</span>
            </button>
          </li>
        );
      })}
      {issues.length > max && (
        <li className="text-muted-foreground text-[11px]">… e mais {issues.length - max}.</li>
      )}
    </ul>
  );
}

function ProjectSummary({ issues }: { issues: PlcIssue[] }) {
  const project = usePlcStore((s) => s.project);
  const free = freeChannels(project);
  const cpu = project.rack.modules.find((m) => m.category === "cpu");
  return (
    <>
      <section>
        <Title>Projeto do CLP</Title>
        <Row k="CPU" v={cpu ? cpu.label : "— (não configurada)"} />
        <Row k="Módulos" v={project.rack.modules.length} />
        <Row k="Variáveis" v={project.variables.length} />
        <Row k="Blocos" v={project.programBlocks.length} />
        <Row k="Tempo de ciclo" v={`${project.cycleTimeMs} ms`} />
        <Row
          k="Canais livres"
          v={`${free.di} DI · ${free.do} DO · ${free.ai} AI · ${free.ao} AO`}
        />
      </section>
      <section>
        <Title>Verificação ({issues.length})</Title>
        <IssueList issues={issues} />
      </section>
      <p className="text-[11px] text-muted-foreground">
        Selecione um módulo, variável ou bloco no editor para ver e editar as propriedades.
      </p>
    </>
  );
}

function ModuleProps({ id }: { id: string }) {
  const project = usePlcStore((s) => s.project);
  const recordUndo = usePlcStore((s) => s.recordUndo);
  const updateModule = usePlcStore((s) => s.updateModule);
  const moveModule = usePlcStore((s) => s.moveModule);
  const removeModule = usePlcStore((s) => s.removeModule);
  const mod = project.rack.modules.find((m) => m.id === id);
  const io = useMemo(
    () => computeRackIo(project.rack).find((m) => m.moduleId === id),
    [project.rack, id],
  );
  const byAddress = useMemo(() => {
    const map = new Map<string, string>();
    for (const v of project.variables) {
      const p = v.address ? parseAddress(v.address) : null;
      if (p) map.set(formatAddress(p), v.name || "(sem nome)");
    }
    return map;
  }, [project.variables]);
  if (!mod) return <p className="text-muted-foreground">Módulo removido.</p>;
  const def = catalogDef(mod.catalogKey);
  const idx = project.rack.modules.findIndex((m) => m.id === id);

  return (
    <>
      <section>
        <Title>Módulo · slot {idx + 1}</Title>
        <label className="block text-[11px] text-muted-foreground mb-1" htmlFor="plc-mod-label">
          Descrição
        </label>
        <input
          id="plc-mod-label"
          className="w-full h-8 px-2 rounded border border-border bg-input text-[12px] outline-none focus:border-primary"
          value={mod.label}
          maxLength={80}
          onFocus={recordUndo}
          onChange={(e) => updateModule(id, { label: e.target.value })}
        />
        <div className="mt-2">
          <Row k="Tipo" v={CATEGORY_LABEL[mod.category] ?? mod.category} />
          <Row k="Catálogo" v={def?.description ?? "—"} />
          <Row k="Canais" v={io && io.channels.length > 0 ? io.channels.length : "—"} />
          <Row k="Endereços" v={io && io.ranges.length > 0 ? io.ranges.join(", ") : "—"} />
        </div>
        <div className="mt-3 flex gap-2">
          <button
            type="button"
            disabled={idx <= 0}
            onClick={() => {
              recordUndo();
              moveModule(id, -1);
            }}
            className="min-h-8 flex-1 inline-flex items-center justify-center gap-1 rounded border border-border text-[11px] hover:bg-accent disabled:opacity-40"
          >
            <ArrowUp className="h-3.5 w-3.5" /> Subir
          </button>
          <button
            type="button"
            disabled={idx >= project.rack.modules.length - 1}
            onClick={() => {
              recordUndo();
              moveModule(id, 1);
            }}
            className="min-h-8 flex-1 inline-flex items-center justify-center gap-1 rounded border border-border text-[11px] hover:bg-accent disabled:opacity-40"
          >
            <ArrowDown className="h-3.5 w-3.5" /> Descer
          </button>
          <button
            type="button"
            onClick={() => {
              recordUndo();
              removeModule(id);
            }}
            className="min-h-8 px-3 inline-flex items-center gap-1 rounded border border-destructive/40 text-destructive text-[11px] hover:bg-destructive/10"
          >
            <Trash className="h-3.5 w-3.5" /> Remover
          </button>
        </div>
        <p className="mt-2 text-[10px] text-muted-foreground">
          Mudar a ordem muda os endereços dos módulos seguintes. Variáveis já endereçadas não são
          alteradas — confira a verificação.
        </p>
      </section>
      {io && io.channels.length > 0 && (
        <section>
          <Title>Canais</Title>
          <table className="w-full text-[11px] font-mono">
            <thead className="text-muted-foreground">
              <tr>
                <th className="text-left font-normal py-0.5">Canal</th>
                <th className="text-left font-normal">Endereço</th>
                <th className="text-left font-normal">Variável</th>
              </tr>
            </thead>
            <tbody>
              {io.channels.map((ch) => (
                <tr key={ch.address} className="border-t border-border/40">
                  <td className="py-0.5">
                    {ch.kind.toUpperCase()} {ch.channel}
                    {ch.onboard ? "*" : ""}
                  </td>
                  <td>{ch.address}</td>
                  <td
                    className={
                      byAddress.has(ch.address) ? "text-foreground" : "text-muted-foreground"
                    }
                  >
                    {byAddress.get(ch.address) ?? "livre"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {io.channels.some((c) => c.onboard) && (
            <p className="mt-1 text-[10px] text-muted-foreground">* E/S integrada da CPU.</p>
          )}
        </section>
      )}
    </>
  );
}

function VariableProps({ id, issues }: { id: string; issues: PlcIssue[] }) {
  const project = usePlcStore((s) => s.project);
  const v = project.variables.find((x) => x.id === id);
  const refs = useMemo(() => (v ? variableUsages(project, v) : []), [project, v]);
  if (!v) return <p className="text-muted-foreground">Variável removida.</p>;
  const mine = issues.filter((i) => i.target.kind === "variable" && i.target.id === id);
  const usage = effectiveUsage(v);
  return (
    <>
      <section>
        <Title>Variável</Title>
        <Row k="Nome" v={v.name || "—"} />
        <Row k="Endereço" v={v.address || "— (simbólica)"} />
        <Row k="Tipo" v={v.type} />
        <Row k="Uso" v={usage ? usageLabel(usage) : "— (não definido)"} />
        <Row
          k="Valor inicial"
          v={v.initialValue === undefined || v.initialValue === null ? "—" : String(v.initialValue)}
        />
        <Row k="Retentiva" v={v.retentive ? "sim" : "não"} />
        <Row k="Comentário" v={v.comment || "—"} />
        <p className="mt-1 text-[10px] text-muted-foreground">
          Edite na tabela de variáveis (clique na linha).
        </p>
      </section>
      <section>
        <Title>Verificação</Title>
        <IssueList issues={mine} />
      </section>
      <section>
        <Title>Referência cruzada ({refs.length})</Title>
        {refs.length === 0 ? (
          <p className="text-muted-foreground text-[11px]">
            Não usada nos blocos (Ladder gravado no bloco e ST).
          </p>
        ) : (
          <ul className="space-y-0.5 font-mono text-[11px]" data-testid="plc-var-xref">
            {refs.map((r, i) => (
              <li key={i} className="flex justify-between gap-2">
                <span>
                  {r.block} · {r.where}
                </span>
                <span
                  className={r.access === "escrita" ? "text-amber-500" : "text-muted-foreground"}
                >
                  {r.access}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}

function BlockProps({ id, issues }: { id: string; issues: PlcIssue[] }) {
  const project = usePlcStore((s) => s.project);
  const recordUndo = usePlcStore((s) => s.recordUndo);
  const updateBlock = usePlcStore((s) => s.updateBlock);
  const b = project.programBlocks.find((x) => x.id === id);
  if (!b) return <p className="text-muted-foreground">Bloco removido.</p>;
  const mine = issues.filter((i) => i.target.kind === "block" && i.target.id === id);
  const rungs = Array.isArray(b.ladder?.rungs) ? b.ladder.rungs.length : 0;
  const lines = b.code ? b.code.split("\n").filter((l) => l.trim()).length : 0;
  return (
    <>
      <section>
        <Title>
          Bloco {b.type}
          {b.number}
        </Title>
        <label className="block text-[11px] text-muted-foreground mb-1" htmlFor="plc-block-name">
          Nome
        </label>
        <input
          id="plc-block-name"
          className="w-full h-8 px-2 rounded border border-border bg-input text-[12px] font-mono outline-none focus:border-primary"
          value={b.name}
          maxLength={64}
          onFocus={recordUndo}
          onChange={(e) => updateBlock(id, { name: e.target.value })}
        />
        <label
          className="block text-[11px] text-muted-foreground mt-2 mb-1"
          htmlFor="plc-block-comment"
        >
          Comentário
        </label>
        <textarea
          id="plc-block-comment"
          rows={2}
          className="w-full px-2 py-1 rounded border border-border bg-input text-[12px] outline-none focus:border-primary"
          value={b.comment}
          maxLength={500}
          onFocus={recordUndo}
          onChange={(e) => updateBlock(id, { comment: e.target.value })}
        />
        <div className="mt-2">
          <Row
            k="Linguagem"
            v={b.language === "ladder" ? "Ladder" : b.language === "fbd" ? "FBD" : "ST"}
          />
          {b.language === "ladder" && <Row k="Redes gravadas" v={rungs} />}
          <Row k="ST (linhas)" v={lines || "—"} />
        </div>
      </section>
      <section>
        <Title>Verificação</Title>
        <IssueList issues={mine} />
      </section>
    </>
  );
}
