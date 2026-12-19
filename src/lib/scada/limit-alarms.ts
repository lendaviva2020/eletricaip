/**
 * Alarmes de limite configurados pelo engenheiro → definições do motor de
 * alarmes ISA-18.2. Puro e testado.
 */
import { LimitAlarmSchema, type LimitAlarm } from "@/lib/hmi/hmi-model";
import type { ExtendedAlarmDefinition } from "./types";

export const LIMIT_ALARM_PREFIX = "cfg_";

export interface LimitAlarmInput {
  tag: string;
  kind: LimitAlarm["kind"];
  limit?: number;
  trigger?: boolean;
  deadband?: number;
  delayS?: number;
  priority: LimitAlarm["priority"];
  description: string;
}

/** Próximo id livre ALM1, ALM2… */
export function nextLimitAlarmId(existing: readonly LimitAlarm[]): string {
  const used = new Set(existing.map((a) => a.id));
  for (let i = 1; i < 1_000_000; i += 1) {
    const id = `ALM${i}`;
    if (!used.has(id)) return id;
  }
  return `ALM${existing.length + 1}`;
}

/** Valida a entrada do formulário (mesmo schema salvo no projeto). */
export function buildLimitAlarm(
  input: LimitAlarmInput,
  id: string,
): { ok: true; alarm: LimitAlarm } | { ok: false; error: string } {
  // eslint-disable-next-line no-control-regex
  const description = input.description.replace(/[\u0000-\u001f\u007f]/g, " ").trim();
  if (input.kind !== "DIGITAL" && (input.limit === undefined || !Number.isFinite(input.limit))) {
    return { ok: false, error: "Informe o valor do limite." };
  }
  const parsed = LimitAlarmSchema.safeParse({
    id,
    tag: input.tag,
    kind: input.kind,
    limit: input.kind === "DIGITAL" ? undefined : input.limit,
    trigger: input.kind === "DIGITAL" ? (input.trigger ?? true) : undefined,
    deadband: input.kind === "DIGITAL" ? 0 : Math.max(0, input.deadband ?? 0),
    delayS: Math.round(input.delayS ?? 0),
    priority: input.priority,
    description,
    enabled: true,
  });
  if (!parsed.success) {
    const field = parsed.error.issues[0]?.path[0];
    const msg =
      field === "description"
        ? "Descreva o alarme (3 a 120 caracteres)."
        : field === "tag"
          ? "Tag inválida."
          : field === "delayS"
            ? "Atraso entre 0 e 600 s."
            : "Dados do alarme inválidos.";
    return { ok: false, error: msg };
  }
  return { ok: true, alarm: parsed.data };
}

/** Texto curto da condição: "> 80", "< 10", "= LIGADO". */
export function describeCondition(a: LimitAlarm): string {
  if (a.kind === "DIGITAL") return a.trigger ? "= 1 (ligado)" : "= 0 (desligado)";
  return `${a.kind === "HIGH" ? "≥" : "≤"} ${a.limit?.toLocaleString("pt-BR")}`;
}

export function limitAlarmToDefinition(a: LimitAlarm, projectId: string): ExtendedAlarmDefinition {
  return {
    id: `${LIMIT_ALARM_PREFIX}${a.id}`,
    projectId,
    tagId: a.tag,
    tagName: a.tag,
    description: a.description,
    alarmClass: "PROCESS",
    severity: a.priority,
    analogLimits:
      a.kind === "DIGITAL"
        ? undefined
        : {
            high: a.kind === "HIGH" ? a.limit : null,
            low: a.kind === "LOW" ? a.limit : null,
            hysteresis: a.deadband,
            delayOnMs: a.delayS * 1000,
          },
    discreteTriggerValue: a.kind === "DIGITAL" ? a.trigger : undefined,
    requireAck: true,
    autoClear: false,
    enabled: a.enabled,
  };
}
