import { useMemo, useState } from "react";
import { SidebarSearch, SidebarShell, normalizeSearch } from "./sidebar-primitives";
import { useI18n } from "@/lib/i18n";
import { useProjectStore } from "@/lib/project-store";
import { toast } from "sonner";
import { cn } from "@/lib/utils";

/**
 * Posição livre para widget inserido por toque/clique (celular não tem arrastar).
 * Grade de 4 colunas a partir dos elementos existentes, sem sobrepor.
 */
export function nextFreeWidgetPosition(count: number): { x: number; y: number } {
  const col = count % 4;
  const row = Math.floor(count / 4);
  return { x: 40 + col * 180, y: 40 + row * 120 };
}

/**
 * Widgets HMI. `id` é a chave do catálogo do editor (KIND_CATALOG, não muda:
 * projetos salvos usam esses nomes); `label` é o nome exibido.
 */
export const WIDGET_GROUPS: { title: string; widgets: { id: string; label: string }[] }[] = [
  {
    title: "Indicadores",
    widgets: [
      { id: "Gauge", label: "Mostrador (gauge)" },
      { id: "Numeric Display", label: "Valor numérico" },
      { id: "Level Indicator", label: "Indicador de nível" },
      { id: "Trend", label: "Tendência" },
    ],
  },
  {
    title: "Controles",
    widgets: [
      { id: "Button", label: "Botão" },
      { id: "Switch", label: "Chave liga/desliga" },
      { id: "Slider", label: "Controle deslizante" },
      { id: "Input Field", label: "Campo de entrada" },
    ],
  },
  {
    title: "Alarmes",
    widgets: [
      { id: "Alarm Banner", label: "Faixa de alarme" },
      { id: "Alarm Table", label: "Tabela de alarmes" },
    ],
  },
  {
    title: "Máquinas",
    widgets: [
      { id: "Motor", label: "Motor" },
      { id: "Bomba", label: "Bomba" },
      { id: "Válvula", label: "Válvula" },
    ],
  },
  {
    title: "Enfeites",
    widgets: [
      { id: "Pipe", label: "Tubulação" },
      { id: "Tanque", label: "Tanque" },
      { id: "Texto", label: "Texto" },
    ],
  },
];

/** Insere o widget numa posição livre e devolve o id criado ("" se o tipo não existe). */
export function insertWidget(id: string): string {
  const store = useProjectStore.getState();
  const nodeId = store.addNode(id, nextFreeWidgetPosition(store.nodes.length));
  if (nodeId) store.select(nodeId);
  return nodeId;
}

/** Lista de widgets com busca: arrastar (desktop) ou tocar (celular) para inserir. */
export function WidgetPaletteList({
  onInserted,
  className,
}: {
  /** Chamado após inserir por toque/clique (ex.: abrir o vínculo de tag). */
  onInserted?: (nodeId: string, label: string) => void;
  className?: string;
}) {
  const { t } = useI18n();
  const [query, setQuery] = useState("");
  const groups = useMemo(() => {
    const q = normalizeSearch(query);
    if (!q) return WIDGET_GROUPS;
    return WIDGET_GROUPS.map((g) => ({
      ...g,
      widgets: normalizeSearch(g.title).includes(q)
        ? g.widgets
        : g.widgets.filter(
            (w) => normalizeSearch(w.label).includes(q) || normalizeSearch(w.id).includes(q),
          ),
    })).filter((g) => g.widgets.length > 0);
  }, [query]);

  return (
    <div className={cn("flex min-h-0 flex-col", className)} data-testid="hmi-widget-palette">
      <SidebarSearch
        title="Widgets HMI"
        placeholder="Mostrador, motor, alarme..."
        value={query}
        onChange={setQuery}
      />
      <div className="px-2 pb-3 space-y-3 overflow-auto scrollbar-thin">
        {groups.length === 0 && (
          <p className="px-2 py-3 text-[11px] text-muted-foreground">
            {t("sidebarSearch.noResults")}
          </p>
        )}
        {groups.map((group) => (
          <div key={group.title}>
            <div className="px-2 py-1 text-[10px] uppercase tracking-[0.16em] text-muted-foreground">
              {group.title}
            </div>
            <div className="grid gap-1">
              {group.widgets.map((widget) => (
                <button
                  key={widget.id}
                  type="button"
                  draggable
                  title="Arraste para a tela ou toque para inserir"
                  onClick={() => {
                    const nodeId = insertWidget(widget.id);
                    if (!nodeId) {
                      toast.error(`Não foi possível inserir ${widget.label}.`);
                      return;
                    }
                    toast.success(`${widget.label} inserido na tela`);
                    onInserted?.(nodeId, widget.label);
                  }}
                  onDragStart={(event) => {
                    event.dataTransfer.setData("application/scada-widget", widget.id);
                    event.dataTransfer.effectAllowed = "move";
                  }}
                  className="w-full min-h-9 text-left px-2 py-2 rounded border border-border bg-card/60 text-[11px] hover:bg-accent cursor-grab active:cursor-grabbing"
                  data-testid={`hmi-widget-${widget.id}`}
                >
                  {widget.label}
                </button>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function EditorScadaSidebar() {
  return (
    <SidebarShell>
      <WidgetPaletteList />
    </SidebarShell>
  );
}
