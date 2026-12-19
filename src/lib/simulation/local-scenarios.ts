// Cenários de teste executados NO NAVEGADOR (projeto local de demonstração,
// sem servidor). Usa o mesmo motor puro e os mesmos schemas Zod do servidor
// (test-scenario-engine.ts); nada é gravado e nenhum equipamento é acionado.
import { buildScenarioPreset, type ScenarioMotorSpec, type ScenarioType } from "./scenario-motors";
import { Expectations, ScenarioConfig, runScenario, type RunMetrics } from "./test-scenario-engine";

export interface LocalScenarioRun {
  id: string;
  type: ScenarioType;
  label: string;
  passed: boolean;
  failures: string[];
  metrics: RunMetrics;
  durationMs: number;
  /** Momento da execução (ISO). */
  ranAt: string;
}

export type LocalScenarioResult =
  { ok: true; run: LocalScenarioRun } | { ok: false; error: string };

let localSeq = 0;

/** Monta o roteiro do tipo escolhido com os motores do unifilar e executa localmente. */
export function runLocalScenario(
  type: ScenarioType,
  motors: readonly ScenarioMotorSpec[],
  now: () => number = () => Date.now(),
): LocalScenarioResult {
  if (motors.length === 0) {
    return {
      ok: false,
      error: "Desenhe motores com potência no unifilar antes de executar o cenário.",
    };
  }
  const preset = buildScenarioPreset(type, motors);
  const config = ScenarioConfig.safeParse(preset.config);
  if (!config.success) {
    return {
      ok: false,
      error: `Roteiro inválido: ${config.error.issues.map((i) => i.path.join(".")).join(", ")}`,
    };
  }
  const expected = Expectations.safeParse(preset.expected);
  if (!expected.success) return { ok: false, error: "Expectativas do roteiro inválidas." };
  const started = now();
  try {
    const outcome = runScenario(config.data, expected.data);
    return {
      ok: true,
      run: {
        id: `local-${++localSeq}`,
        type,
        label: preset.label,
        passed: outcome.evaluation.passed,
        failures: outcome.evaluation.failures,
        metrics: outcome.metrics,
        durationMs: Math.max(0, Math.round(now() - started)),
        ranAt: new Date(started).toISOString(),
      },
    };
  } catch (err) {
    return { ok: false, error: (err as Error).message };
  }
}
