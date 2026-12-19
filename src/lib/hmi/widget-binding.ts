/**
 * Vínculo guiado de tag para widgets HMI (ISA-101: cada indicador mostra uma
 * grandeza; cada comando escreve um sinal). Puro e testado.
 */

export type WidgetTagType = "BOOL" | "NUMBER" | "ANY" | "NONE";

const NUMERIC = new Set(["gauge", "display", "level", "trend", "slider", "input", "tank"]);
const BOOLEAN = new Set(["button", "switch", "motor", "pump", "valve"]);
const NO_TAG = new Set(["alarm_banner", "alarm_table", "pipe"]);

/** Tipo de tag que o widget espera (NONE = não usa tag: alarmes e tubulação). */
export function widgetExpectedTagType(kind: string): WidgetTagType {
  if (NO_TAG.has(kind)) return "NONE";
  if (NUMERIC.has(kind)) return "NUMBER";
  if (BOOLEAN.has(kind)) return "BOOL";
  return "ANY";
}

/** O tipo de dado da tag (BOOL, REAL, INT, STRING…) serve para este widget? */
export function isTagTypeCompatible(expected: WidgetTagType, dataType: string): boolean {
  const t = dataType.toUpperCase();
  if (expected === "ANY") return true;
  if (expected === "NONE") return false;
  if (expected === "BOOL") return t === "BOOL";
  return t === "REAL" || t === "INT" || t === "DINT" || t === "LREAL" || t === "WORD";
}

/** Ordena: compatíveis primeiro, depois por nome. Não descarta nenhuma. */
export function rankTagsForWidget<T extends { name: string; type: string }>(
  options: readonly T[],
  expected: WidgetTagType,
): Array<T & { compatible: boolean }> {
  return options
    .map((o) => ({ ...o, compatible: isTagTypeCompatible(expected, o.type) }))
    .sort((a, b) =>
      a.compatible === b.compatible ? a.name.localeCompare(b.name) : a.compatible ? -1 : 1,
    );
}

/** Rótulo curto do tipo esperado, para o diálogo. */
export function expectedTypeLabel(expected: WidgetTagType): string {
  switch (expected) {
    case "BOOL":
      return "sinal digital (liga/desliga)";
    case "NUMBER":
      return "valor numérico";
    case "NONE":
      return "não usa tag";
    default:
      return "qualquer tipo";
  }
}
