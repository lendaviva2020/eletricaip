// SCADA — estado dos equipamentos a partir dos tags publicados e junção da
// frota do diagrama com a atual. Puro (sem store), usado no ciclo e na
// sincronização com o editor.

import type { EquipmentTelemetry, ScadaTagDefinition } from "./types";

/**
 * Estado medido do equipamento a partir dos tags PUBLICADOS com o prefixo da
 * tag (`M1_RUN`, `M1_FAULT`, `M1_CURRENT_A`, `M1_SPEED_RPM`, `M1_TEMP_C` — os
 * mesmos do CCM). Sem tag com qualidade boa, nada muda (nunca é presumido).
 */
export function deriveEquipmentFromTags(
  eq: EquipmentTelemetry,
  tags: Record<string, ScadaTagDefinition>,
): EquipmentTelemetry {
  const good = (suffix: string): ScadaTagDefinition | undefined => {
    const t = tags[`${eq.tag}_${suffix}`];
    return t && t.quality === "GOOD" ? t : undefined;
  };
  const run = good("RUN");
  const fault = good("FAULT");
  const current = good("CURRENT_A");
  const speed = good("SPEED_RPM");
  const temp = good("TEMP_C");
  if (!run && !fault && !current && !speed && !temp) return eq;
  let status = eq.status;
  if (fault?.value === true) status = "TRIPPED";
  else if (run) status = run.value === true ? "RUNNING" : "STOPPED";
  const num = (t: ScadaTagDefinition | undefined, fallback: number | undefined) =>
    t && typeof t.value === "number" && Number.isFinite(t.value) ? t.value : fallback;
  const next: EquipmentTelemetry = {
    ...eq,
    status,
    currentA: num(current, eq.currentA) ?? 0,
    speedRpm: num(speed, eq.speedRpm),
    temperatureC: num(temp, eq.temperatureC),
  };
  return next.status === eq.status &&
    next.currentA === eq.currentA &&
    next.speedRpm === eq.speedRpm &&
    next.temperatureC === eq.temperatureC
    ? eq
    : next;
}

/**
 * Junta a frota nova (do diagrama) com a atual: dados de projeto vêm do
 * diagrama; estado e medições já publicados são preservados.
 */
export function mergeEquipmentFleet(
  next: Record<string, EquipmentTelemetry>,
  current: Record<string, EquipmentTelemetry>,
): Record<string, EquipmentTelemetry> {
  const out: Record<string, EquipmentTelemetry> = {};
  for (const [id, eq] of Object.entries(next)) {
    const prev = current[id];
    out[id] = prev
      ? {
          ...eq,
          status: prev.status,
          mode: prev.mode,
          voltageV: prev.voltageV,
          currentA: prev.currentA,
          powerFactor: prev.powerFactor,
          frequencyHz: prev.frequencyHz,
          speedRpm: prev.speedRpm,
          temperatureC: prev.temperatureC,
          runningHours: prev.runningHours,
          startsCount: prev.startsCount,
          lastMaintenance: prev.lastMaintenance,
          alarmsCount: prev.alarmsCount,
          linkedTags: Array.from(new Set([...(eq.linkedTags ?? []), ...(prev.linkedTags ?? [])])),
        }
      : eq;
  }
  return out;
}
