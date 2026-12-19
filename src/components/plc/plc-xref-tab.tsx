/**
 * Aba "Ref. cruzada" do editor CLP: para cada variável, onde é lida/escrita
 * nos blocos (Ladder gravado no bloco, ST e páginas FBD do FB Electric
 * Studio), variáveis sem uso e escrita em mais de um lugar (bobina dupla).
 */
import { useMemo, useState } from "react";
import { MagnifyingGlass } from "@phosphor-icons/react";
import { usePlcStore } from "@/lib/plc/store";
import { variableUsages, type VariableUsageRef } from "@/lib/plc/cross-reference";
import { useUnifiedProjectStore } from "@/lib/model/unified-store";
import { useStudioNavigation } from "@/lib/compact-studio/integration/plc-block-pages";
import { useEditorStore } from "@/lib/editor/store";

export function PlcXrefTab() {
  const project = usePlcStore((s) => s.project);
  const select = usePlcStore((s) => s.select);
  const setActiveTab = usePlcStore((s) => s.setActiveTab);
  const setActiveBlock = usePlcStore((s) => s.setActiveBlock);
  const studio = useUnifiedProjectStore((s) => s.doc.compactStudio);
  const setActiveMode = useEditorStore((s) => s.setActiveMode);
  const [query, setQuery] = useState("");

  const data = useMemo(
    () =>
      project.variables.map((v) => {
        const refs = variableUsages(project, v, studio);
        return { v, refs, writes: refs.filter((r) => r.access === "escrita").length };
      }),
    [project, studio],
  );

  const openRef = (r: VariableUsageRef) => {
    // Uso numa página FBD do Studio: abre a página no FB Electric Studio.
    if (r.studioPageId) {
      useStudioNavigation.getState().requestPage(r.studioPageId);
      setActiveMode("compactStudio");
      return;
    }
    setActiveTab("blocks");
    setActiveBlock(r.blockId);
    select({ kind: "block", id: r.blockId });
  };
  const q = query.trim().toLowerCase();
  const rows = data.filter(({ v }) => !q || `${v.name} ${v.address}`.toLowerCase().includes(q));
  const unused = data.filter((d) => d.refs.length === 0).length;
  const doubles = data.filter((d) => d.writes > 1).length;

  return (
    <div className="rounded-md border border-border glass overflow-hidden" data-testid="plc-xref">
      <div className="flex flex-wrap items-center gap-2 px-3 py-2 border-b border-border">
        <span className="text-[10px] font-mono font-bold uppercase text-muted-foreground">
          Referência cruzada
        </span>
        <span className="text-[11px] text-muted-foreground">
          {unused} sem uso ·{" "}
          <span className={doubles ? "text-amber-500" : ""}>
            {doubles} escrita(s) em mais de um lugar
          </span>
        </span>
        <div className="relative ml-auto w-full sm:w-56">
          <MagnifyingGlass className="absolute left-2 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
          <input
            aria-label="Buscar na referência cruzada"
            placeholder="Buscar variável…"
            className="h-8 w-full pl-7 pr-2 rounded border border-border bg-input text-[12px] font-mono outline-none focus:border-primary"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
      </div>
      {project.variables.length === 0 ? (
        <div className="py-10 text-center text-[11px] text-muted-foreground">
          Nenhuma variável cadastrada.
        </div>
      ) : (
        <div className="divide-y divide-border/40">
          {rows.map(({ v, refs, writes }) => (
            <div key={v.id} className="px-3 py-2 text-[11px]">
              <button
                type="button"
                onClick={() => {
                  setActiveTab("variables");
                  select({ kind: "variable", id: v.id });
                }}
                className="min-h-8 inline-flex items-center gap-2 font-mono text-foreground hover:text-primary"
              >
                {v.name || "(sem nome)"}
                <span className="text-muted-foreground">{v.address || "—"}</span>
                {writes > 1 && <span className="text-amber-500">escrita {writes}×</span>}
              </button>
              {refs.length === 0 ? (
                <div className="pl-2 text-muted-foreground">sem uso nos blocos</div>
              ) : (
                <ul className="pl-2 flex flex-wrap gap-1">
                  {refs.map((r, i) => (
                    <li key={i}>
                      <button
                        type="button"
                        onClick={() => openRef(r)}
                        data-testid={r.studioPageId ? "plc-xref-fbd-ref" : undefined}
                        className={`min-h-8 rounded border px-2 font-mono text-[10px] hover:bg-accent ${
                          r.access === "escrita"
                            ? "border-amber-500/40 text-amber-500"
                            : "border-border text-muted-foreground"
                        }`}
                      >
                        {r.block} · {r.where} · {r.access}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
