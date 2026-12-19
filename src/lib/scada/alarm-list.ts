/**
 * Lista de alarmes do operador (ISA-18.2 / EEMUA 191): ordenação e comentário
 * no reconhecimento. Puro e testado.
 */
import type { ScadaAlarmItem } from "./types";

export type AlarmSort = "recent" | "priority" | "tag" | "unackFirst";

const PRIORITY_RANK: Record<ScadaAlarmItem["priority"], number> = {
  CRITICAL: 0,
  HIGH: 1,
  MEDIUM: 2,
  LOW: 3,
  INFO: 4,
};

/** Ordena sem alterar a lista original. Empate = mais recente primeiro. */
export function sortAlarms(alarms: readonly ScadaAlarmItem[], mode: AlarmSort): ScadaAlarmItem[] {
  const byRecent = (a: ScadaAlarmItem, b: ScadaAlarmItem) => b.timestamp - a.timestamp;
  const list = [...alarms];
  switch (mode) {
    case "priority":
      return list.sort(
        (a, b) => PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] || byRecent(a, b),
      );
    case "tag":
      return list.sort((a, b) => a.tag.localeCompare(b.tag, "pt-BR") || byRecent(a, b));
    case "unackFirst":
      return list.sort(
        (a, b) =>
          Number(b.state === "UNACK") - Number(a.state === "UNACK") ||
          PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] ||
          byRecent(a, b),
      );
    default:
      return list.sort(byRecent);
  }
}

export const MAX_ACK_COMMENT = 200;

/** Comentário do operador: sem caracteres de controle, espaços normalizados, ≤ 200. */
export function sanitizeOperatorComment(raw: string): string {
  return (
    raw
      // eslint-disable-next-line no-control-regex
      .replace(/[\u0000-\u001f\u007f]/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, MAX_ACK_COMMENT)
  );
}
