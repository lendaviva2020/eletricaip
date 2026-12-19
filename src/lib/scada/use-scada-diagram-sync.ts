/**
 * Mantém a frota do SCADA igual ao diagrama aberto no editor. Montado na tela
 * supervisória e no modo Alarmes. Só age quando o diagrama em memória é do
 * MESMO projeto do SCADA (aberto direto em /scada, o diagrama pode ser de
 * outro projeto — aí vale o snapshot salvo, montado pelo layout).
 */
import { useEffect } from "react";
import { useDiagramStore } from "@/lib/diagram/store";
import { useProjectStore } from "@/lib/project-store";
import { useScadaStore } from "./scada-store";
import { scadaEquipmentsFromDiagram } from "./canonical-bridge";

const DEBOUNCE_MS = 400;

function syncNow(): void {
  const scada = useScadaStore.getState();
  if (!scada.currentProjectId) return;
  if (useProjectStore.getState().projectId !== scada.currentProjectId) return;
  scada.syncDiagramEquipments(scadaEquipmentsFromDiagram(useDiagramStore.getState().doc));
}

export function useScadaDiagramSync(): void {
  const projectId = useScadaStore((s) => s.currentProjectId);
  useEffect(() => {
    if (!projectId) return;
    syncNow();
    let timer: ReturnType<typeof setTimeout> | null = null;
    const unsub = useDiagramStore.subscribe((state, prev) => {
      if (state.doc === prev.doc) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(syncNow, DEBOUNCE_MS);
    });
    return () => {
      unsub();
      if (timer) clearTimeout(timer);
    };
  }, [projectId]);
}
