// Cenários de teste a partir dos motores do PRÓPRIO projeto.
//
// Antes os cenários rodavam numa planta fixa de 8 motores de 5,5 kW (M01…M08)
// que não tinha relação com o diagrama do usuário. Agora a lista de motores
// vem do unifilar: tag e potência informadas no motor. Motor sem potência não
// entra (não presumimos valor) e é listado como pendência.

import type { DiagramDoc } from "@/lib/diagram/schema";

export interface ScenarioMotorSpec {
  id: string;
  name: string;
  power_kW: number;
  voltage_V?: number;
}

export interface ScenarioMotorsResult {
  motors: ScenarioMotorSpec[];
  /** Tags (ou ids) de motores sem potência informada. */
  missingPower: string[];
}

/** Máximo aceito pelo servidor por cenário. */
export const MAX_SCENARIO_MOTORS = 16;

/** Id aceito pelo motor de cenários: alfanumérico/sublinhado, até 16 caracteres. */
export function scenarioMotorId(raw: string): string {
  const id = raw
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^A-Za-z0-9_]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 16);
  return id || "M";
}

function positive(v: unknown): number | undefined {
  return typeof v === "number" && Number.isFinite(v) && v > 0 ? v : undefined;
}

/** Motores do unifilar do projeto (folha unifilar), sem duplicar ids. */
export function scenarioMotorsFromDiagram(
  doc: Pick<DiagramDoc, "nodes"> | null | undefined,
): ScenarioMotorsResult {
  const motors: ScenarioMotorSpec[] = [];
  const missingPower: string[] = [];
  const used = new Set<string>();
  const nodes = Object.values(doc?.nodes ?? {})
    .filter((n) => n.sheet === "unifilar" && n.params.kind === "motor")
    .sort((a, b) => a.position.x - b.position.x || a.position.y - b.position.y);

  for (const n of nodes) {
    const params = n.params as Record<string, unknown>;
    const tag = typeof params.tag === "string" && params.tag.trim() ? params.tag.trim() : n.id;
    const power = positive(params.power_kW);
    if (power === undefined) {
      missingPower.push(tag);
      continue;
    }
    if (motors.length >= MAX_SCENARIO_MOTORS) break;
    let id = scenarioMotorId(tag);
    for (let i = 2; used.has(id); i++) id = `${scenarioMotorId(tag).slice(0, 13)}_${i}`;
    used.add(id);
    motors.push({ id, name: tag, power_kW: power, voltage_V: positive(params.voltage_V) });
  }
  return { motors, missingPower };
}

export type ScenarioType =
  "normal" | "fault_injection" | "protection_test" | "interlock_test" | "performance" | "custom";

export interface ScenarioPreset {
  label: string;
  description: string;
  config: {
    duration_s: number;
    dt_s: number;
    motors: ScenarioMotorSpec[];
    steps: Array<Record<string, unknown>>;
  };
  expected: Record<string, unknown>;
}

/** Roteiros determinísticos montados sobre os motores do projeto. */
export function buildScenarioPreset(
  type: ScenarioType,
  motors: readonly ScenarioMotorSpec[],
): ScenarioPreset {
  const startAll = Object.fromEntries(motors.map((m) => [m.id, true]));
  const first = motors[0]?.id ?? "";
  const second = motors[1]?.id ?? first;
  const base = { duration_s: 60, dt_s: 0.1, motors: [...motors] };
  switch (type) {
    case "normal":
      return {
        label: "Partida e operação nominal",
        description: "Liga o sistema aos 2 s e confere que todos os motores do projeto partem.",
        config: { ...base, steps: [{ at_s: 2, start: true, motorCmd: startAll }] },
        expected: { allMotorsRunning: true },
      };
    case "fault_injection":
      return {
        label: `Falha injetada (sobrecarga em ${first})`,
        description: `Parte os motores e injeta sobrecarga em ${first} aos 15 s; a proteção deve agir.`,
        config: {
          ...base,
          steps: [
            { at_s: 2, start: true, motorCmd: startAll },
            { at_s: 15, faultInject: { [first]: "overload" } },
          ],
        },
        expected: { anyMotorTripped: true },
      };
    case "protection_test":
      return {
        label: `Teste de proteção (curto em ${second})`,
        description: `Parte os motores e injeta curto-circuito em ${second} aos 10 s; a proteção instantânea deve agir.`,
        config: {
          ...base,
          steps: [
            { at_s: 2, start: true, motorCmd: startAll },
            { at_s: 10, faultInject: { [second]: "short" } },
          ],
        },
        expected: { anyMotorTripped: true },
      };
    case "interlock_test":
      return {
        label: "Intertravamento de emergência",
        description:
          "Parte os motores e aciona a emergência aos 10 s; o sistema trava e só libera no rearme.",
        config: {
          ...base,
          steps: [
            { at_s: 2, start: true, motorCmd: startAll },
            { at_s: 10, estop: true },
            { at_s: 25, estop: false, reset: true },
          ],
        },
        expected: { noMotorTripped: true },
      };
    case "performance":
      return {
        label: "Partida simultânea",
        description: "Mede corrente e temperatura de pico com todos os motores partindo juntos.",
        config: { ...base, steps: [{ at_s: 1, start: true, motorCmd: startAll }] },
        expected: { allMotorsRunning: true },
      };
    case "custom":
      return {
        label: "Roteiro livre",
        description:
          "Liga o sistema aos 2 s e observa o comportamento sem verificações automáticas.",
        config: { ...base, steps: [{ at_s: 2, start: true, motorCmd: startAll }] },
        expected: {},
      };
  }
}
