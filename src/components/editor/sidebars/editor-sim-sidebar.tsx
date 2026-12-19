import { useState } from "react";
import { Play, Square, ArrowsClockwise } from "@phosphor-icons/react";
import { SidebarShell } from "./sidebar-primitives";
import { useEditorStore } from "@/lib/editor/store";
import { useProjectStore } from "@/lib/project-store";
import { startLocalSimulation, disconnect, isLocalRunning } from "@/lib/runtime-client";
import { useMotorControlStore } from "@/lib/simulation/motor-control-store";
import { useSafetyStore } from "@/lib/simulation/safety-core";
import { useI18n } from "@/lib/i18n";

export function EditorSimSidebar() {
  const { t } = useI18n();
  const [searchQuery, setSearchQuery] = useState("");
  const [drafts, setDrafts] = useState<Record<string, string>>({});

  const editorTags = useEditorStore((s) => s.editorTags);
  const forceTagValue = useEditorStore((s) => s.forceTagValue);
  const releaseTag = useEditorStore((s) => s.releaseTag);

  const projectTags = useProjectStore((s) => s.tags);
  // Simulação = motor de proteção dos motores do unifilar (mesmo do canvas/CCM).
  const running = useMotorControlStore((s) => s.ticking);
  const motorCount = useMotorControlStore((s) => s.fleet.length);
  const rejection = useMotorControlStore((s) => s.lastRejection);
  const emergency = useSafetyStore((s) => s.emergencyLatched);

  const toggleSimulation = async () => {
    const mcc = useMotorControlStore.getState();
    if (running) {
      mcc.setTicking(false);
      if (isLocalRunning()) await disconnect();
    } else {
      mcc.setTicking(true);
      // Publica os valores dos motores simulados nas tags (sem sinal inventado).
      if (useMotorControlStore.getState().ticking && !useProjectStore.getState().runtime.connected)
        startLocalSimulation();
    }
  };

  // Build list of active tags from both stores
  const allTags: Array<{
    id: string;
    name: string;
    source: "plc" | "scada";
    type: "BOOL" | "INT" | "REAL" | "STRING";
    value: boolean | number | string;
    forced: boolean;
  }> = [];

  // 1. Add Ladder PLC tags
  Object.values(editorTags).forEach((t) => {
    allTags.push({
      id: t.id,
      name: t.name,
      source: "plc",
      type: t.type,
      value: t.value,
      forced: t.forced,
    });
  });

  // 2. Add SCADA / HMI tags
  Object.entries(projectTags).forEach(([key, val]) => {
    // Avoid duplication if the tag matches a PLC tag name
    if (allTags.find((t) => t.name.toUpperCase() === key.toUpperCase())) return;

    allTags.push({
      id: `scada-${key}`,
      name: key,
      source: "scada",
      type: typeof val === "boolean" ? "BOOL" : "REAL",
      value: val,
      forced: false,
    });
  });

  // Filter tags by search query
  const filteredTags = allTags.filter((t) =>
    t.name.toLowerCase().includes(searchQuery.toLowerCase()),
  );

  const handleToggleBool = (tagId: string, currentVal: boolean, source: "plc" | "scada") => {
    if (source === "plc") {
      forceTagValue(tagId, !currentVal);
    } else {
      const tagName = tagId.replace("scada-", "");
      useProjectStore.setState((s) => ({ tags: { ...s.tags, [tagName]: !currentVal } }));
    }
  };

  const commitNumber = (tagId: string, raw: string, source: "plc" | "scada") => {
    const val = Number(raw.replace(",", "."));
    setDrafts((d) => {
      const next = { ...d };
      delete next[tagId];
      return next;
    });
    if (raw.trim() === "" || !Number.isFinite(val)) return;
    if (source === "plc") {
      forceTagValue(tagId, val);
    } else {
      const tagName = tagId.replace("scada-", "");
      useProjectStore.setState((s) => ({ tags: { ...s.tags, [tagName]: val } }));
    }
  };

  const handleRelease = (tagId: string) => {
    releaseTag(tagId);
  };

  return (
    <SidebarShell width={240}>
      <div className="p-3 border-b border-border bg-card/10 shrink-0">
        <div className="flex items-center justify-between text-[11px] font-display font-semibold uppercase tracking-wider mb-2 text-foreground">
          <span>{t("editors.simControls")}</span>
          {running && <span className="h-1.5 w-1.5 rounded-full bg-success energized" />}
        </div>

        {/* Start / Stop Trigger */}
        <button
          type="button"
          onClick={toggleSimulation}
          disabled={!running && (motorCount === 0 || emergency)}
          data-testid="sim-sidebar-toggle"
          style={{ background: running ? "none" : "var(--gradient-primary)" }}
          className={`w-full h-9 rounded flex items-center justify-center gap-2 text-[11px] font-bold uppercase tracking-wider cursor-pointer border transition-all disabled:cursor-not-allowed disabled:opacity-50 ${
            running
              ? "border-destructive text-destructive hover:bg-destructive/10"
              : "border-primary text-primary-foreground hover:opacity-90"
          }`}
        >
          {running ? (
            <>
              <Square className="h-3.5 w-3.5 fill-current" />
              <span>Parar simulação</span>
            </>
          ) : (
            <>
              <Play className="h-3.5 w-3.5 fill-current" />
              <span>{t("editors.startSim")}</span>
            </>
          )}
        </button>
        <p className="mt-2 text-[10px] leading-snug text-muted-foreground">
          {emergency
            ? "Emergência simulada travada — rearme no canvas."
            : motorCount === 0
              ? "Sem motores no unifilar: desenhe um ramal para simular."
              : `${motorCount} motor(es) do unifilar. Simulação local, sem comando de campo.`}
        </p>
        {rejection && <p className="mt-1 text-[10px] text-destructive">{rejection.reason}</p>}
      </div>

      <div className="px-3 py-3 space-y-4 overflow-auto scrollbar-thin flex-1">
        {/* SEARCH FILTER */}
        <div>
          <div className="text-[9px] uppercase font-display font-semibold tracking-[0.16em] text-muted-foreground mb-1">
            {t("editors.searchVarTag")}
          </div>
          <input
            type="text"
            aria-label="Buscar variavel ou tag"
            title="Buscar variavel ou tag"
            placeholder="Nome da tag"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full h-8 px-2 rounded bg-input border border-border text-[11px] outline-none focus:ring-1 focus:ring-primary font-mono"
          />
        </div>

        {/* WATCH TABLE */}
        <div className="space-y-2">
          <div className="text-[9px] uppercase font-display font-semibold tracking-[0.16em] text-muted-foreground flex items-center justify-between">
            <span>Watch List / Forçamento</span>
            <span className="text-[8px] font-mono text-primary uppercase">
              {filteredTags.length} tags
            </span>
          </div>

          {filteredTags.length === 0 ? (
            <div className="text-[10px] text-muted-foreground italic text-center p-3 border border-dashed border-border/40 rounded bg-card/20">
              {allTags.length === 0
                ? "O projeto ainda não tem tags (Ladder, CLP ou SCADA)."
                : "Nenhuma tag com esse nome."}
            </div>
          ) : (
            <div className="space-y-2">
              {filteredTags.map((tag) => {
                const isBool = tag.type === "BOOL" || typeof tag.value === "boolean";
                const numVal = Number(tag.value) || 0;

                return (
                  <div
                    key={tag.id}
                    className={`p-2 rounded border border-border/50 bg-card/40 flex flex-col gap-1.5 transition-all ${
                      tag.forced ? "border-warning/40 bg-warning/5" : ""
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span
                        className="text-[11px] font-mono font-bold tracking-tight text-foreground truncate max-w-[130px]"
                        title={tag.name}
                      >
                        {tag.name}
                      </span>
                      <span
                        className={`text-[8px] font-mono font-semibold px-1 rounded uppercase ${
                          tag.source === "plc"
                            ? "bg-primary/20 text-primary"
                            : "bg-success/20 text-success"
                        }`}
                      >
                        {tag.source}
                      </span>
                    </div>

                    <div className="flex items-center justify-between gap-2">
                      {isBool ? (
                        <button
                          onClick={() => handleToggleBool(tag.id, Boolean(tag.value), tag.source)}
                          className={`h-8 px-2 rounded text-[10px] font-bold uppercase tracking-wider cursor-pointer border transition-all ${
                            tag.value
                              ? "bg-success/20 border-success text-success"
                              : "bg-muted-foreground/10 border-border text-muted-foreground"
                          }`}
                        >
                          {tag.value ? "TRUE" : "FALSE"}
                        </button>
                      ) : (
                        <input
                          type="number"
                          inputMode="decimal"
                          aria-label={`Valor de ${tag.name}`}
                          title={`Valor de ${tag.name} (Enter aplica)`}
                          value={drafts[tag.id] ?? String(numVal)}
                          onChange={(e) => setDrafts((d) => ({ ...d, [tag.id]: e.target.value }))}
                          onBlur={(e) => commitNumber(tag.id, e.target.value, tag.source)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") (e.target as HTMLInputElement).blur();
                          }}
                          className="h-8 w-full min-w-0 flex-1 rounded border border-border bg-input px-2 font-mono text-[11px] outline-none focus:ring-1 focus:ring-primary"
                        />
                      )}

                      {tag.forced && tag.source === "plc" && (
                        <button
                          type="button"
                          onClick={() => handleRelease(tag.id)}
                          title="Liberar Forçamento (Release)"
                          className="h-8 w-8 shrink-0 rounded bg-warning/20 border border-warning/40 text-warning flex items-center justify-center cursor-pointer hover:bg-warning/35 transition-all"
                        >
                          <ArrowsClockwise className="h-3 w-3" />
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
    </SidebarShell>
  );
}
