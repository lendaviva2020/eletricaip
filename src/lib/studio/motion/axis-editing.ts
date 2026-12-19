// ============================================================================
// Cadastro de eixos de movimento (PLCopen Motion) do Studio IEC — puro.
// Só valores digitados pelo engenheiro: todo campo numérico é obrigatório e
// nenhum valor é presumido (nada de 1000 mm/s ou 5000 mm/s² "padrão").
// ============================================================================

import type { IndustrialProject, MotionAxis } from "../canonical/types";
import { generateUuid } from "../canonical/uuid";
import { validateIecIdentifier } from "../pou-editing";

/** Campos do formulário, como texto digitado. */
export interface AxisFormInput {
  name: string;
  unit: string;
  minPosition: string;
  maxPosition: string;
  maxVelocity: string;
  maxAcceleration: string;
  maxDeceleration: string;
}

export const EMPTY_AXIS_FORM: AxisFormInput = {
  name: "",
  unit: "",
  minPosition: "",
  maxPosition: "",
  maxVelocity: "",
  maxAcceleration: "",
  maxDeceleration: "",
};

export type AxisFormErrors = Partial<Record<keyof AxisFormInput, string>>;

export interface AxisValues {
  name: string;
  unit: string;
  minPosition: number;
  maxPosition: number;
  maxVelocity: number;
  maxAcceleration: number;
  maxDeceleration: number;
}

export type AxisEditResult =
  { ok: true; project: IndustrialProject; id: string } | { ok: false; errors: AxisFormErrors };

/** Número digitado (aceita vírgula decimal); vazio/inválido = null. */
function parseNumber(raw: string): number | null {
  const t = raw.trim().replace(",", ".");
  if (!t || !/^[-+]?\d*\.?\d+(e[-+]?\d+)?$/i.test(t)) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

/** Valida o formulário. Nomes conflitantes são conferidos contra os outros eixos. */
export function validateAxisForm(
  project: IndustrialProject,
  input: AxisFormInput,
  exceptId?: string,
): { ok: true; values: AxisValues } | { ok: false; errors: AxisFormErrors } {
  const errors: AxisFormErrors = {};
  const name = input.name.trim();
  const nameErr = validateIecIdentifier(name);
  if (nameErr) errors.name = nameErr;
  else if (
    project.motionAxes.some((a) => a.id !== exceptId && a.name.toLowerCase() === name.toLowerCase())
  )
    errors.name = `Já existe o eixo '${name}'.`;

  const unit = input.unit.trim();
  if (!unit) errors.unit = "Informe a unidade (ex.: mm, graus).";
  else if (unit.length > 16) errors.unit = "Unidade muito longa (máximo 16 caracteres).";

  const req = (key: keyof AxisFormInput, label: string, positive: boolean): number | null => {
    const n = parseNumber(input[key]);
    if (n === null) {
      errors[key] = input[key].trim() ? `${label}: número inválido.` : `Informe ${label}.`;
      return null;
    }
    if (positive && n <= 0) {
      errors[key] = `${label} deve ser maior que zero.`;
      return null;
    }
    return n;
  };
  const minPosition = req("minPosition", "o limite inferior", false);
  const maxPosition = req("maxPosition", "o limite superior", false);
  const maxVelocity = req("maxVelocity", "a velocidade máxima", true);
  const maxAcceleration = req("maxAcceleration", "a aceleração máxima", true);
  const maxDeceleration = req("maxDeceleration", "a desaceleração máxima", true);
  if (minPosition !== null && maxPosition !== null && minPosition >= maxPosition)
    errors.maxPosition = "O limite superior deve ser maior que o inferior.";

  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return {
    ok: true,
    values: {
      name,
      unit,
      minPosition: minPosition as number,
      maxPosition: maxPosition as number,
      maxVelocity: maxVelocity as number,
      maxAcceleration: maxAcceleration as number,
      maxDeceleration: maxDeceleration as number,
    },
  };
}

/** Formulário preenchido com os valores de um eixo existente (para edição). */
export function axisToForm(axis: MotionAxis): AxisFormInput {
  const s = (n: number | undefined) => (n === undefined ? "" : String(n));
  return {
    name: axis.name,
    unit: axis.unit,
    minPosition: s(axis.minPosition),
    maxPosition: s(axis.maxPosition),
    maxVelocity: s(axis.maxVelocity),
    maxAcceleration: s(axis.maxAcceleration),
    maxDeceleration: s(axis.maxDeceleration),
  };
}

export function addMotionAxis(project: IndustrialProject, input: AxisFormInput): AxisEditResult {
  const v = validateAxisForm(project, input);
  if (!v.ok) return v;
  const id = generateUuid();
  const axisIndex = project.motionAxes.reduce((m, a) => Math.max(m, a.axisIndex + 1), 0);
  // Posição inicial = limite inferior se 0 estiver fora da faixa (o eixo nunca nasce violando).
  const start = v.values.minPosition > 0 || v.values.maxPosition < 0 ? v.values.minPosition : 0;
  const axis: MotionAxis = {
    id,
    projectId: project.id,
    name: v.values.name,
    axisIndex,
    state: "DISABLED",
    unit: v.values.unit,
    maxVelocity: v.values.maxVelocity,
    maxAcceleration: v.values.maxAcceleration,
    maxDeceleration: v.values.maxDeceleration,
    minPosition: v.values.minPosition,
    maxPosition: v.values.maxPosition,
    currentPosition: start,
    targetPosition: start,
    currentVelocity: 0,
    isVirtual: true,
  };
  return {
    ok: true,
    id,
    project: {
      ...project,
      motionAxes: [...project.motionAxes, axis],
      updatedAt: new Date().toISOString(),
    },
  };
}

export function updateMotionAxis(
  project: IndustrialProject,
  axisId: string,
  input: AxisFormInput,
): AxisEditResult {
  const current = project.motionAxes.find((a) => a.id === axisId);
  if (!current) return { ok: false, errors: { name: "Eixo não encontrado." } };
  const v = validateAxisForm(project, input, axisId);
  if (!v.ok) return v;
  const pos = Math.min(
    Math.max(current.currentPosition, v.values.minPosition),
    v.values.maxPosition,
  );
  const axis: MotionAxis = {
    ...current,
    ...v.values,
    currentPosition: pos,
    targetPosition: pos,
    currentVelocity: 0,
    state: "DISABLED",
  };
  return {
    ok: true,
    id: axisId,
    project: {
      ...project,
      motionAxes: project.motionAxes.map((a) => (a.id === axisId ? axis : a)),
      // Grupos que referenciam o eixo continuam válidos (mesmo id).
      updatedAt: new Date().toISOString(),
    },
  };
}

export function deleteMotionAxis(project: IndustrialProject, axisId: string): IndustrialProject {
  return {
    ...project,
    motionAxes: project.motionAxes.filter((a) => a.id !== axisId),
    motionGroups: project.motionGroups.map((g) =>
      g.axisIds.includes(axisId) ? { ...g, axisIds: g.axisIds.filter((id) => id !== axisId) } : g,
    ),
    updatedAt: new Date().toISOString(),
  };
}
