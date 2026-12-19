/**
 * Configurações do supervisório que TÊM efeito: ciclo de atualização (o
 * relógio da tela) e o alarme sonoro (ISA-18.2: anúncio de alarme novo de
 * prioridade alta). Puro e testado.
 */
import type { ScadaAlarmItem } from "./types";

/** Ciclos aceitos (ms). Valores antigos fora da lista caem no padrão. */
export const SCAN_CYCLE_OPTIONS = [250, 500, 1000, 2000] as const;
export const DEFAULT_SCAN_CYCLE_MS = 1000;

export function effectiveScanCycleMs(value: number | undefined | null): number {
  return SCAN_CYCLE_OPTIONS.find((v) => v === value) ?? DEFAULT_SCAN_CYCLE_MS;
}

export function formatScanCycle(ms: number): string {
  return ms >= 1000 ? `${(ms / 1000).toLocaleString("pt-BR")} s` : `${ms} ms`;
}

/** Prioridades que tocam o alarme sonoro. */
const SOUNDING = new Set<ScadaAlarmItem["priority"]>(["CRITICAL", "HIGH"]);

/** Chave da ocorrência (o mesmo ponto pode disparar de novo depois). */
export const occurrenceKey = (a: Pick<ScadaAlarmItem, "id" | "timestamp">) =>
  `${a.id}@${a.timestamp}`;

/**
 * Ocorrências NOVAS que devem soar: não reconhecidas, de prioridade crítica ou
 * alta e não restauradas do banco (abrir a página não dispara a sirene).
 */
export function alarmsToAnnounce(
  seen: ReadonlySet<string>,
  alarms: readonly ScadaAlarmItem[],
): ScadaAlarmItem[] {
  return alarms.filter(
    (a) =>
      a &&
      !seen.has(occurrenceKey(a)) &&
      a.state === "UNACK" &&
      SOUNDING.has(a.priority) &&
      a.origin !== "RESTORED",
  );
}

/** Toca? Habilitado nas configurações, volume > 0 e não silenciado no cabeçalho. */
export function shouldSound(enabled: boolean, volumePct: number, muted: boolean): boolean {
  return enabled && !muted && volumePct > 0;
}

/** Volume 0–100 % → ganho 0–0,3 (limite para não assustar o operador). */
export function volumeToGain(volumePct: number): number {
  const v = Math.min(100, Math.max(0, Number.isFinite(volumePct) ? volumePct : 0));
  return (v / 100) * 0.3;
}
