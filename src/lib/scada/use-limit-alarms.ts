/**
 * Registra no motor de alarmes os alarmes de limite salvos no projeto (tela de
 * processo → `alarms`). Ao trocar de projeto o motor é limpo; este hook os
 * registra de novo. Montado na tela supervisória e no modo Alarmes.
 */
import { useEffect, useRef } from "react";
import { useHmiStore } from "@/lib/hmi/hmi-store";
import { useScadaStore } from "./scada-store";
import { scadaAlarmEngine } from "./scada-core";
import { limitAlarmToDefinition } from "./limit-alarms";

export function useLimitAlarmRegistration(): void {
  const projectId = useScadaStore((s) => s.currentProjectId);
  const alarms = useHmiStore((s) => s.doc.alarms);
  const registered = useRef<Set<string>>(new Set());

  useEffect(() => {
    const next = new Set<string>();
    if (projectId) {
      for (const a of alarms ?? []) {
        const def = limitAlarmToDefinition(a, projectId);
        scadaAlarmEngine.registerDefinition(def);
        next.add(def.id);
      }
    }
    for (const id of registered.current) {
      if (!next.has(id)) scadaAlarmEngine.removeDefinition(id);
    }
    registered.current = next;
  }, [projectId, alarms]);
}
