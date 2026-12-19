// Cenários de teste de planta — persistência + execução headless determinística.
//
// A execução reutiliza o motor de planta puro (`plant-engine.ts`): o mesmo
// modelo que alimenta o painel de simulação roda aqui sem UI, com um roteiro
// de entradas agendadas por tempo. Resultado gravado em `test_scenario_runs`.
//
// Autorização: usamos o cliente do próprio usuário (RLS aplica). As policies
// exigem membership do tenant; escrita exige papel owner/admin/engineer.

import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import type { Database, Json } from "@/integrations/supabase/types";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { dbError } from "@/lib/security/db-error";
import {
  Expectations,
  ScenarioConfig,
  ScenarioInput,
  UpdateInput,
  runScenario,
  type RunMetrics,
} from "@/lib/simulation/test-scenario-engine";

// O motor puro mora em test-scenario-engine.ts (também roda no navegador).
export {
  evaluate,
  runScenario,
  type RunMetrics,
  type RunOutcome,
  type ScenarioEvaluation,
} from "@/lib/simulation/test-scenario-engine";

// ---------------------------------------------------------------------------
// Server functions
// ---------------------------------------------------------------------------

/** Tipos serializáveis espelhando os JSONB persistidos. */
export interface ScenarioStepJson {
  at_s: number;
  start?: boolean;
  stop?: boolean;
  estop?: boolean;
  reset?: boolean;
  motorCmd?: Record<string, boolean>;
  faultInject?: Record<string, string>;
  ambientTemp_C?: number;
  plantTemp_C?: number;
  smoke?: boolean;
  exhaustDemand?: boolean;
  undervoltage?: boolean;
}

export interface ScenarioMotorJson {
  id: string;
  name?: string;
  power_kW: number;
  voltage_V?: number;
  ratedRpm?: number;
  tripTemp_C?: number;
}

export interface ScenarioConfigJson {
  duration_s: number;
  dt_s: number;
  motors?: ScenarioMotorJson[];
  steps: ScenarioStepJson[];
}

export interface ScenarioExpectationsJson {
  allMotorsRunning?: boolean;
  anyMotorTripped?: boolean;
  noMotorTripped?: boolean;
  estopLatched?: boolean;
  maxCurrent_A?: number;
  maxTemp_C?: number;
  motorStarts?: Record<string, number>;
}

/** Resumo serializável retornado ao cliente (a linha crua não é serializável). */
export interface ScenarioSummary {
  id: string;
  name: string;
  description: string | null;
  scenarioType: string;
  config: ScenarioConfigJson;
  expected: ScenarioExpectationsJson | null;
  tags: string[];
  isTemplate: boolean;
  createdAt: string;
  updatedAt: string;
  lastRunAt: string | null;
  lastRunResult: { passed: boolean } | null;
}

function normalizeConfig(raw: unknown): ScenarioConfigJson {
  const parsed = ScenarioConfig.safeParse(raw ?? {});
  return parsed.success ? parsed.data : ScenarioConfig.parse({});
}

function normalizeExpected(raw: unknown): ScenarioExpectationsJson | null {
  if (raw == null) return null;
  const parsed = Expectations.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

function normalizeLastRun(raw: unknown): { passed: boolean } | null {
  if (!raw || typeof raw !== "object") return null;
  const passed = (raw as { passed?: unknown }).passed;
  return typeof passed === "boolean" ? { passed } : null;
}

function normalizeScenarioRow(row: Record<string, unknown>): ScenarioSummary {
  return {
    id: String(row.id),
    name: String(row.name),
    description: typeof row.description === "string" ? row.description : null,
    scenarioType: String(row.scenario_type),
    config: normalizeConfig(row.plant_config),
    expected: normalizeExpected(row.expected_results),
    tags: Array.isArray(row.tags) ? (row.tags as string[]) : [],
    isTemplate: row.is_template === true,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
    lastRunAt: typeof row.last_run_at === "string" ? row.last_run_at : null,
    lastRunResult: normalizeLastRun(row.last_run_result),
  };
}

export const listTestScenarios = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) =>
    z.object({ projectId: z.string().uuid().optional() }).parse(input ?? {}),
  )
  .handler(async ({ data, context }) => {
    const db = context.supabase;
    let query = db
      .from("test_scenarios")
      .select(
        "id, project_id, name, description, scenario_type, plant_config, expected_results, tags, is_template, created_at, updated_at, last_run_at, last_run_result",
      );
    if (data.projectId) query = query.eq("project_id", data.projectId);

    const { data: rows, error } = await query.order("created_at", { ascending: false }).limit(200);
    if (error) throw dbError("listTestScenarios", error);
    return ((rows ?? []) as Array<Record<string, unknown>>).map(normalizeScenarioRow);
  });

export const createTestScenario = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => ScenarioInput.parse(input))
  .handler(async ({ data, context }) => {
    const db = context.supabase;
    const { data: row, error } = await db
      .from("test_scenarios")
      .insert({
        project_id: data.projectId,
        name: data.name,
        description: data.description ?? null,
        scenario_type: data.scenarioType,
        plant_config: data.config as unknown as Json,
        expected_results: (data.expected ?? null) as unknown as Json,
        tags: data.tags,
        is_template: data.isTemplate,
        created_by: context.userId,
      })
      .select("id")
      .single();
    if (error) throw dbError("createTestScenario", error);
    return { ok: true as const, id: String(row.id) };
  });

export const updateTestScenario = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => UpdateInput.parse(input))
  .handler(async ({ data, context }) => {
    const db = context.supabase;
    const patch: Database["public"]["Tables"]["test_scenarios"]["Update"] = {};
    if (data.name !== undefined) patch.name = data.name;
    if (data.description !== undefined) patch.description = data.description;
    if (data.scenarioType !== undefined) patch.scenario_type = data.scenarioType;
    if (data.config !== undefined) patch.plant_config = data.config as unknown as Json;
    if (data.expected !== undefined) patch.expected_results = data.expected as unknown as Json;
    if (data.tags !== undefined) patch.tags = data.tags;
    if (data.isTemplate !== undefined) patch.is_template = data.isTemplate;

    const { error } = await db.from("test_scenarios").update(patch).eq("id", data.id);
    if (error) throw dbError("updateTestScenario", error);
    return { ok: true as const };
  });

export const deleteTestScenario = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ id: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    const db = context.supabase;
    const { error } = await db.from("test_scenarios").delete().eq("id", data.id);
    if (error) throw dbError("deleteTestScenario", error);
    return { ok: true as const };
  });

/** Resumo serializável de uma execução. */
export interface RunSummary {
  id: string;
  runNumber: number;
  status: string;
  startedAt: string;
  completedAt: string | null;
  durationMs: number | null;
  passed: boolean | null;
  failureReason: string | null;
  metrics: RunMetrics | null;
}

function normalizeRunRow(row: Record<string, unknown>): RunSummary {
  const rawMetrics = row.metrics;
  let metrics: RunMetrics | null = null;
  if (rawMetrics && typeof rawMetrics === "object") {
    const m = rawMetrics as Partial<RunMetrics>;
    metrics = {
      duration_s: Number(m.duration_s ?? 0),
      maxCurrent_A: Number(m.maxCurrent_A ?? 0),
      maxTemp_C: Number(m.maxTemp_C ?? 0),
      motorStarts: m.motorStarts ?? {},
      motorsRunning: Number(m.motorsRunning ?? 0),
      exhaustorsRunning: Number(m.exhaustorsRunning ?? 0),
      exhaustCycles: Number(m.exhaustCycles ?? 0),
      estopLatched: m.estopLatched === true,
      generalAlarm: m.generalAlarm === true,
      trips: Array.isArray(m.trips) ? m.trips : [],
    };
  }
  return {
    id: String(row.id),
    runNumber: Number(row.run_number ?? 0),
    status: String(row.status),
    startedAt: String(row.started_at),
    completedAt: typeof row.completed_at === "string" ? row.completed_at : null,
    durationMs: typeof row.duration_ms === "number" ? row.duration_ms : null,
    passed: typeof row.passed === "boolean" ? row.passed : null,
    failureReason: typeof row.failure_reason === "string" ? row.failure_reason : null,
    metrics,
  };
}

export const listScenarioRuns = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ scenarioId: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    const db = context.supabase;
    const { data: rows, error } = await db
      .from("test_scenario_runs")
      .select(
        "id, run_number, status, started_at, completed_at, duration_ms, metrics, passed, failure_reason",
      )
      .eq("scenario_id", data.scenarioId)
      .order("started_at", { ascending: false })
      .limit(100);
    if (error) throw dbError("listScenarioRuns", error);
    return ((rows ?? []) as Array<Record<string, unknown>>).map(normalizeRunRow);
  });

/** Executa o cenário de forma headless e persiste a execução. */
export const runTestScenario = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ scenarioId: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    const db = context.supabase;

    const { data: scenario, error: loadErr } = await db
      .from("test_scenarios")
      .select("id, plant_config, expected_results")
      .eq("id", data.scenarioId)
      .maybeSingle();
    if (loadErr) throw dbError("runTestScenario", loadErr);
    if (!scenario) throw new Error("scenario_not_found");

    const config = ScenarioConfig.parse(scenario.plant_config ?? {});
    const expected = scenario.expected_results
      ? Expectations.parse(scenario.expected_results)
      : undefined;

    const startedAtMs = Date.now();
    const outcome = runScenario(config, expected);
    const durationMs = Date.now() - startedAtMs;

    const { data: run, error: runErr } = await db
      .from("test_scenario_runs")
      .insert({
        scenario_id: scenario.id,
        status: "completed",
        duration_ms: durationMs,
        plant_initial_state: outcome.initial as unknown as Json,
        plant_final_state: outcome.final as unknown as Json,
        metrics: outcome.metrics as unknown as Json,
        passed: outcome.evaluation.passed,
        failure_reason: outcome.evaluation.failures.join(" ") || null,
        created_by: context.userId,
      })
      .select("id")
      .single();
    if (runErr) throw dbError("runTestScenario", runErr);

    const { error: updErr } = await db
      .from("test_scenarios")
      .update({
        last_run_at: new Date(startedAtMs).toISOString(),
        last_run_result: {
          passed: outcome.evaluation.passed,
          metrics: outcome.metrics,
        } as unknown as Json,
      })
      .eq("id", scenario.id);
    if (updErr) throw dbError("runTestScenario", updErr);

    return {
      ok: true as const,
      runId: String(run.id),
      passed: outcome.evaluation.passed,
      failures: outcome.evaluation.failures,
      metrics: outcome.metrics,
      tags: outcome.tags,
      durationMs,
    };
  });
