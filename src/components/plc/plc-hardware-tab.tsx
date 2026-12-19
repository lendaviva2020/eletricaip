/**
 * Aba Hardware do editor CLP: catálogo genérico de módulos e o rack, com os
 * endereços de E/S calculados para cada módulo (`computeRackIo`). Clicar num
 * módulo seleciona-o para o painel de propriedades.
 */
import { useMemo } from "react";
import { toast } from "sonner";
import { ArrowDown, ArrowUp, GridFour, Plus, Trash } from "@phosphor-icons/react";
import { usePlcStore } from "@/lib/plc/store";
import { HARDWARE_CATALOG, type ModuleCategory } from "@/lib/plc/types";
import { canAddModule, validateRack } from "@/lib/plc/rack-validation";
import { computeRackIo } from "@/lib/plc/io-addressing";

const GROUPS: { title: string; cats: ModuleCategory[] }[] = [
  { title: "CPU", cats: ["cpu"] },
  { title: "Entradas e saídas", cats: ["di", "do", "ai", "ao"] },
  { title: "Comunicação e fonte", cats: ["comm", "power"] },
];

const DOT: Record<ModuleCategory, string> = {
  cpu: "bg-primary",
  di: "bg-[#3fb6d6]",
  ai: "bg-[#3fb6d6]",
  do: "bg-[#5fd699]",
  ao: "bg-[#5fd699]",
  comm: "bg-[#f3c44b]",
  power: "bg-[#f3c44b]",
};

export function PlcHardwareTab() {
  const project = usePlcStore((s) => s.project);
  const selection = usePlcStore((s) => s.selection);
  const select = usePlcStore((s) => s.select);
  const recordUndo = usePlcStore((s) => s.recordUndo);
  const addModule = usePlcStore((s) => s.addModule);
  const removeModule = usePlcStore((s) => s.removeModule);
  const moveModule = usePlcStore((s) => s.moveModule);
  const io = useMemo(() => computeRackIo(project.rack), [project.rack]);
  const issues = validateRack(project.rack);
  const mods = project.rack.modules;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-[280px_1fr] gap-4" data-testid="plc-hardware">
      <div className="rounded-md border border-border glass p-3">
        <div className="text-[10px] font-mono font-bold uppercase text-muted-foreground mb-2">
          Catálogo genérico
        </div>
        {GROUPS.map((g) => (
          <div key={g.title} className="mb-2">
            <div className="px-1 pb-1 text-[10px] text-muted-foreground">{g.title}</div>
            <div className="space-y-0.5">
              {HARDWARE_CATALOG.filter((d) => g.cats.includes(d.category)).map((def) => (
                <button
                  key={def.key}
                  type="button"
                  data-testid={`plc-catalog-${def.key}`}
                  onClick={() => {
                    const check = canAddModule(project.rack, def.category);
                    if (!check.allowed) {
                      toast.error(check.reason);
                      return;
                    }
                    recordUndo();
                    addModule(def.key, def.label, def.category, def.channels);
                    toast.success(`${def.label} adicionado ao rack`);
                  }}
                  className="w-full min-h-8 text-left px-2 py-1 rounded text-[11px] hover:bg-accent/30 cursor-pointer flex items-center gap-2 transition-colors"
                >
                  <Plus className="h-3.5 w-3.5 text-primary shrink-0" />
                  <span className="min-w-0 flex-1">
                    <span className="block text-foreground font-mono">{def.label}</span>
                    <span className="block text-[10px] text-muted-foreground">
                      {def.description}
                    </span>
                  </span>
                </button>
              ))}
            </div>
          </div>
        ))}
        <p className="px-1 text-[10px] text-muted-foreground">
          Modelos genéricos: o endereçamento depende só do número de canais. O fabricante real é
          escolhido na especificação.
        </p>
      </div>

      <div className="rounded-md border border-border glass p-3 sm:p-4 min-w-0">
        <div className="text-[10px] font-mono font-bold uppercase text-muted-foreground mb-3 flex items-center gap-2">
          <GridFour className="h-3.5 w-3.5 text-primary" /> {project.rack.label}
        </div>
        {issues.length > 0 && (
          <div className="mb-2 space-y-1">
            {issues.map((iss, i) => (
              <div
                key={i}
                className={`text-[11px] px-2 py-1 rounded ${
                  iss.level === "error"
                    ? "text-destructive bg-destructive/10"
                    : "text-amber-500 bg-amber-500/10"
                }`}
              >
                {iss.message}
              </div>
            ))}
          </div>
        )}
        {mods.length === 0 ? (
          <div className="text-[11px] text-muted-foreground py-8 text-center">
            Nenhum módulo. Comece pela CPU e adicione os módulos de E/S do catálogo.
          </div>
        ) : (
          <div className="space-y-1">
            {mods.map((m, i) => {
              const mio = io[i];
              const selected = selection?.kind === "module" && selection.id === m.id;
              return (
                <div
                  key={m.id}
                  data-testid="plc-rack-module"
                  className={`flex items-center gap-2 px-2 py-1.5 rounded border text-[11px] font-mono ${
                    selected ? "border-primary bg-primary/10" : "border-border/60 bg-card/30"
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => select({ kind: "module", id: m.id })}
                    className="min-h-8 flex min-w-0 flex-1 items-center gap-2 text-left"
                  >
                    <span className="w-6 shrink-0 text-muted-foreground text-[10px]">S{i + 1}</span>
                    <span className={`w-2 h-2 rounded-full shrink-0 ${DOT[m.category]}`} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-foreground">{m.label}</span>
                      <span className="block truncate text-[10px] text-muted-foreground">
                        {mio && mio.ranges.length > 0 ? mio.ranges.join(" · ") : "sem E/S"}
                      </span>
                    </span>
                  </button>
                  <button
                    type="button"
                    aria-label="Subir módulo"
                    disabled={i === 0}
                    onClick={() => {
                      recordUndo();
                      moveModule(m.id, -1);
                    }}
                    className="h-8 w-8 shrink-0 inline-flex items-center justify-center rounded text-muted-foreground hover:bg-accent disabled:opacity-30"
                  >
                    <ArrowUp className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    aria-label="Descer módulo"
                    disabled={i === mods.length - 1}
                    onClick={() => {
                      recordUndo();
                      moveModule(m.id, 1);
                    }}
                    className="h-8 w-8 shrink-0 inline-flex items-center justify-center rounded text-muted-foreground hover:bg-accent disabled:opacity-30"
                  >
                    <ArrowDown className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    aria-label="Remover módulo"
                    onClick={() => {
                      recordUndo();
                      removeModule(m.id);
                    }}
                    className="h-8 w-8 shrink-0 inline-flex items-center justify-center rounded text-muted-foreground hover:text-destructive hover:bg-destructive/10"
                  >
                    <Trash className="h-3.5 w-3.5" />
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
