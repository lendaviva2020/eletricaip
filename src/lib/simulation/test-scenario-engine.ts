// Motor puro dos cenários de teste (schemas Zod + execução determinística +
// avaliação). Usado pelo servidor (test-scenarios.functions.ts) e pelo
// navegador no projeto local de demonstração — o MESMO código nos dois.
import { z } from "zod";
import {
  createPlant,
  defaultPlantInputs,
  plantTags,
  stepPlant,
  type InjectedFault,
  type PlantInputs,
  type PlantMotorSpec,
  type PlantState,
} from "@/lib/simulation/plant-engine";

// ---------------------------------------------------------------------------
// Schemas
// ---------------------------------------------------------------------------

export const MotorSpecInput = z.object({
  id: z
    .string()
    .min(1)
    .max(16)
    .regex(/^[A-Za-z0-9_]+$/, "id deve ser alfanumérico"),
  name: z.string().max(64).optional(),
  power_kW: z.number().positive().max(1000),
  voltage_V: z.number().positive().max(30000).optional(),
  ratedRpm: z.number().positive().max(30000).optional(),
  tripTemp_C: z.number().min(0).max(300).optional(),
});

export const FaultKind = z.enum(["none", "overload", "short", "phase"]);

export const ScheduledStep = z.object({
  at_s: z.number().min(0).max(600),
  start: z.boolean().optional(),
  stop: z.boolean().optional(),
  estop: z.boolean().optional(),
  reset: z.boolean().optional(),
  motorCmd: z.record(z.string().min(1).max(16), z.boolean()).optional(),
  faultInject: z.record(z.string().min(1).max(16), FaultKind).optional(),
  ambientTemp_C: z.number().min(-40).max(200).optional(),
  plantTemp_C: z.number().min(-40).max(400).optional(),
  smoke: z.boolean().optional(),
  exhaustDemand: z.boolean().optional(),
  undervoltage: z.boolean().optional(),
});

export const ScenarioConfig = z.object({
  duration_s: z.number().min(1).max(600).default(60),
  dt_s: z.number().min(0.01).max(1).default(0.1),
  // Motores do PRÓPRIO projeto (unifilar). Sem eles o cenário não roda: não há
  // planta padrão inventada.
  motors: z.array(MotorSpecInput).max(16).optional(),
  steps: z.array(ScheduledStep).max(200).default([]),
});

export const Expectations = z.object({
  allMotorsRunning: z.boolean().optional(),
  anyMotorTripped: z.boolean().optional(),
  noMotorTripped: z.boolean().optional(),
  estopLatched: z.boolean().optional(),
  maxCurrent_A: z.number().min(0).optional(),
  maxTemp_C: z.number().min(-40).max(400).optional(),
  motorStarts: z.record(z.string().min(1).max(16), z.number().int().min(0)).optional(),
});

export const ScenarioInput = z.object({
  projectId: z.string().uuid(),
  name: z.string().trim().min(1).max(120),
  description: z.string().max(2000).optional(),
  scenarioType: z
    .enum([
      "normal",
      "fault_injection",
      "protection_test",
      "interlock_test",
      "performance",
      "custom",
    ])
    .default("normal"),
  config: ScenarioConfig.default({ duration_s: 60, dt_s: 0.1, steps: [] }),
  expected: Expectations.optional(),
  tags: z.array(z.string().trim().min(1).max(40)).max(20).default([]),
  isTemplate: z.boolean().default(false),
});

export const UpdateInput = z.object({
  id: z.string().uuid(),
  name: z.string().trim().min(1).max(120).optional(),
  description: z.string().max(2000).optional(),
  scenarioType: z
    .enum([
      "normal",
      "fault_injection",
      "protection_test",
      "interlock_test",
      "performance",
      "custom",
    ])
    .optional(),
  config: ScenarioConfig.optional(),
  expected: Expectations.optional(),
  tags: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
  isTemplate: z.boolean().optional(),
});

// ---------------------------------------------------------------------------
// Motor de execução headless (puro)
// ---------------------------------------------------------------------------

export interface RunMetrics {
  duration_s: number;
  maxCurrent_A: number;
  maxTemp_C: number;
  motorStarts: Record<string, number>;
  motorsRunning: number;
  exhaustorsRunning: number;
  exhaustCycles: number;
  estopLatched: boolean;
  generalAlarm: boolean;
  trips: Array<{ motorId: string; code: string; t: number }>;
}

export interface ScenarioEvaluation {
  passed: boolean;
  failures: string[];
}

export interface RunOutcome {
  initial: PlantState;
  final: PlantState;
  metrics: RunMetrics;
  evaluation: ScenarioEvaluation;
  tags: Record<string, number | boolean>;
}

function toMotorSpecs(
  motors: z.infer<typeof MotorSpecInput>[] | undefined,
): PlantMotorSpec[] | undefined {
  if (!motors || motors.length === 0) return undefined;
  return motors.map((m) => ({
    id: m.id,
    name: m.name ?? m.id,
    power_kW: m.power_kW,
    voltage_V: m.voltage_V,
    ratedRpm: m.ratedRpm,
    tripTemp_C: m.tripTemp_C,
  }));
}

function applyStep(base: PlantInputs, step: z.infer<typeof ScheduledStep>): PlantInputs {
  return {
    ...base,
    start: step.start ?? base.start,
    stop: step.stop ?? base.stop,
    estop: step.estop ?? base.estop,
    reset: step.reset ?? base.reset,
    motorCmd: { ...base.motorCmd, ...(step.motorCmd ?? {}) },
    faultInject: {
      ...base.faultInject,
      ...(step.faultInject as Record<string, InjectedFault> | undefined),
    },
    ambientTemp_C: step.ambientTemp_C ?? base.ambientTemp_C,
    plantTemp_C: step.plantTemp_C ?? base.plantTemp_C,
    smoke: step.smoke ?? base.smoke,
    exhaustDemand: step.exhaustDemand ?? base.exhaustDemand,
    undervoltage: step.undervoltage ?? base.undervoltage,
  };
}

/** Executa o roteiro de forma determinística: mesma entrada → mesmo resultado. */
export function runScenario(
  config: z.infer<typeof ScenarioConfig>,
  expected: z.infer<typeof Expectations> | undefined,
): RunOutcome {
  const specs = toMotorSpecs(config.motors);
  if (!specs) {
    throw new Error(
      "Cenário sem motores do projeto: desenhe os motores (com potência) no unifilar e recrie o cenário.",
    );
  }
  const initial = createPlant(specs);
  const sortedSteps = [...config.steps].sort((a, b) => a.at_s - b.at_s);

  let inputs = defaultPlantInputs();
  let current = initial;
  let stepIndex = 0;

  const trips: RunMetrics["trips"] = [];
  const exhaustEvents = { on: 0, off: 0 };
  const seenFaults = new Set<string>();
  let maxCurrent = 0;
  let maxTemp = 0;
  const motorStarts: Record<string, number> = {};

  const totalSteps = Math.ceil(config.duration_s / config.dt_s);
  for (let i = 0; i <= totalSteps; i++) {
    const t = i * config.dt_s;

    while (stepIndex < sortedSteps.length && sortedSteps[stepIndex].at_s <= t) {
      inputs = applyStep(inputs, sortedSteps[stepIndex]);
      stepIndex++;
    }

    const previous = current;
    current = stepPlant(current, inputs, config.dt_s);

    for (const [motorId, motor] of Object.entries(current.motors)) {
      maxCurrent = Math.max(maxCurrent, motor.current_A);
      maxTemp = Math.max(maxTemp, motor.temp_C);

      const wasRunning = previous.motors[motorId]?.running ?? false;
      if (motor.running && !wasRunning) motorStarts[motorId] = (motorStarts[motorId] ?? 0) + 1;

      if (motor.fault && !seenFaults.has(`${motorId}:${motor.fault.code}`)) {
        seenFaults.add(`${motorId}:${motor.fault.code}`);
        trips.push({ motorId, code: motor.fault.code, t: motor.fault.t });
      }
    }

    for (const [exId, ex] of Object.entries(current.exhaustors)) {
      const wasRunning = previous.exhaustors[exId]?.running ?? false;
      if (ex.running && !wasRunning) exhaustEvents.on++;
      if (!ex.running && wasRunning) exhaustEvents.off++;
    }
  }

  const metrics: RunMetrics = {
    duration_s: config.duration_s,
    maxCurrent_A: Math.round(maxCurrent * 10) / 10,
    maxTemp_C: Math.round(maxTemp * 10) / 10,
    motorStarts,
    motorsRunning: Object.values(current.motors).filter((m) => m.running).length,
    exhaustorsRunning: Object.values(current.exhaustors).filter((e) => e.running).length,
    exhaustCycles: exhaustEvents.on,
    estopLatched: current.estopLatched,
    generalAlarm: current.generalAlarm,
    trips,
  };

  return {
    initial,
    final: current,
    metrics,
    evaluation: evaluate(metrics, expected),
    tags: plantTags(current),
  };
}

export function evaluate(
  metrics: RunMetrics,
  expected: z.infer<typeof Expectations> | undefined,
): ScenarioEvaluation {
  const failures: string[] = [];
  if (!expected) return { passed: true, failures };

  const motorIds = Object.keys(metrics.motorStarts);
  if (expected.allMotorsRunning && metrics.motorsRunning === 0) {
    failures.push("Nenhum motor em funcionamento no final da simulação.");
  }
  if (expected.anyMotorTripped && metrics.trips.length === 0) {
    failures.push("Nenhuma proteção acionou, mas o cenário esperava pelo menos um trip.");
  }
  if (expected.noMotorTripped && metrics.trips.length > 0) {
    failures.push(
      `Proteção acionou indevidamente: ${metrics.trips.map((t) => `${t.motorId}(${t.code})`).join(", ")}.`,
    );
  }
  if (expected.estopLatched !== undefined && metrics.estopLatched !== expected.estopLatched) {
    failures.push(
      `Estado do E-STOP "${metrics.estopLatched}" difere do esperado "${expected.estopLatched}".`,
    );
  }
  if (expected.maxCurrent_A !== undefined && metrics.maxCurrent_A > expected.maxCurrent_A) {
    failures.push(
      `Corrente máxima ${metrics.maxCurrent_A}A excede o limite esperado de ${expected.maxCurrent_A}A.`,
    );
  }
  if (expected.maxTemp_C !== undefined && metrics.maxTemp_C > expected.maxTemp_C) {
    failures.push(
      `Temperatura máxima ${metrics.maxTemp_C}°C excede o limite esperado de ${expected.maxTemp_C}°C.`,
    );
  }
  if (expected.motorStarts) {
    for (const [motorId, expectedStarts] of Object.entries(expected.motorStarts)) {
      const actual = metrics.motorStarts[motorId] ?? 0;
      if (actual !== expectedStarts) {
        failures.push(`Motor ${motorId}: ${actual} partida(s), esperado ${expectedStarts}.`);
      }
    }
  }
  if (motorIds.length === 0 && Object.keys(expected.motorStarts ?? {}).length > 0) {
    failures.push("Nenhum motor registrou partida durante a simulação.");
  }

  return { passed: failures.length === 0, failures };
}
