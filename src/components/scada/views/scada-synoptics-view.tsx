// SCADA SUPERVISÓRIO — Sinóticos
// Não existe planta pronta: o sinótico do processo é desenhado pelo próprio
// usuário no Editor HMI (Tela de processo). Aqui ficam os equipamentos que o
// projeto realmente tem, agrupados pela área (IEC 81346) definida no unifilar.
// Valor sem medição aparece como "—", nunca presumido.

import { useMemo } from "react";
import { TreeStructure } from "@phosphor-icons/react";
import { useScadaStore } from "@/lib/scada/scada-store";
import { areaKeyOf, areaLabelOf } from "@/lib/scada/asset-hierarchy";
import type { EquipmentTelemetry } from "@/lib/scada/types";
import { cn } from "@/lib/utils";

interface AreaGroup {
  key: string;
  label: string;
  items: EquipmentTelemetry[];
}

function groupByArea(equipments: Record<string, EquipmentTelemetry | undefined>): AreaGroup[] {
  const groups = new Map<string, AreaGroup>();
  for (const eq of Object.values(equipments)) {
    if (!eq || !eq.id || !eq.tag) continue;
    const key = areaKeyOf(eq);
    const group = groups.get(key) ?? { key, label: areaLabelOf(eq), items: [] };
    group.items.push(eq);
    groups.set(key, group);
  }
  return [...groups.values()]
    .map((g) => ({ ...g, items: g.items.sort((a, b) => a.tag.localeCompare(b.tag, "pt-BR")) }))
    .sort((a, b) => a.label.localeCompare(b.label, "pt-BR"));
}

function measured(value: number, unit: string): string {
  return Number.isFinite(value) && value > 0 ? `${value} ${unit}` : "—";
}

export function ScadaSynopticsView() {
  const equipments = useScadaStore((s) => s.equipments);
  const setActiveView = useScadaStore((s) => s.setActiveView);
  const areas = useMemo(() => groupByArea(equipments), [equipments]);

  return (
    <div className="flex-1 flex flex-col p-3 overflow-y-auto min-h-0 bg-[#080b11] text-zinc-200 space-y-3">
      <div className="bg-zinc-950/80 border border-zinc-800 rounded-lg px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2 text-zinc-300">
          <TreeStructure className="w-4 h-4 text-zinc-400" />
          <span className="font-semibold text-white">Sinóticos do projeto</span>
        </div>
        <button
          type="button"
          className="min-h-9 rounded-md border border-zinc-700 px-3 text-xs text-sky-300 hover:bg-zinc-900"
          onClick={() => setActiveView("hmi")}
        >
          Desenhar tela no Editor HMI
        </button>
      </div>

      {areas.length === 0 ? (
        <div
          className="rounded-md border border-dashed border-zinc-700 bg-zinc-900/40 p-6 text-center text-xs text-zinc-400"
          data-testid="synoptics-empty"
        >
          Este projeto ainda não tem equipamentos. Monte o diagrama unifilar e desenhe a tela de
          processo no Editor HMI — nada é criado automaticamente.
        </div>
      ) : (
        areas.map((area) => (
          <section key={area.key} className="space-y-2">
            <h3 className="text-[11px] font-mono uppercase tracking-wider text-zinc-400">
              {area.label}
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {area.items.map((eq) => (
                <div
                  key={eq.id}
                  className="bg-zinc-950/80 border border-zinc-800 p-3 rounded-lg flex flex-col justify-between text-xs font-mono"
                >
                  <div className="flex justify-between items-start gap-2">
                    <div className="min-w-0">
                      <span className="text-blue-400 font-bold block">{eq.tag}</span>
                      <span className="text-white font-medium text-[11px] truncate block">
                        {eq.name}
                      </span>
                    </div>
                    <span
                      className={cn(
                        "text-[9px] px-1.5 rounded font-bold uppercase shrink-0",
                        eq.status === "TRIPPED"
                          ? "bg-red-500/20 text-red-300 border border-red-500/40"
                          : "bg-zinc-800 text-zinc-300",
                      )}
                    >
                      {eq.status}
                    </span>
                  </div>
                  <div className="mt-3 pt-2 border-t border-zinc-800/80 flex justify-between gap-2 text-[10px] text-zinc-400">
                    <span>{measured(eq.currentA, "A")}</span>
                    <span>{measured(eq.powerKw, "kW")}</span>
                    <span>Modo: {eq.mode}</span>
                  </div>
                </div>
              ))}
            </div>
          </section>
        ))
      )}
    </div>
  );
}
