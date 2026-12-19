// Simulação elétrica de potência — curto-circuito, seletividade, arco
// elétrico, esforço térmico e queda de tensão.
//
// O cálculo é puro (`@/lib/electrical-sim`); aqui só fazemos a fronteira:
// autorização, validação Zod e persistência em `electrical_simulation_results`.
// Nada disso atesta aptidão para operação industrial (Termos §10).

import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import type { Json } from "@/integrations/supabase/types";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  computeElectricalStudy,
  StudyInput,
  type ElectricalStudyResults,
} from "@/lib/simulation/electrical-study-compute";
import { dbError } from "@/lib/security/db-error";

export type { ElectricalStudyResults };

const RunInput = z.object({
  projectId: z.string().uuid(),
  study: StudyInput,
  persist: z.boolean().default(true),
});

/** Calcula um estudo elétrico e opcionalmente persiste o resultado. */
export const runElectricalStudy = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => RunInput.parse(input))
  .handler(async ({ data, context }) => {
    const startedAtMs = Date.now();
    const computed = computeElectricalStudy(data.study);
    const computationTimeMs = Date.now() - startedAtMs;

    let resultId: string | null = null;
    if (data.persist) {
      const db = context.supabase;
      const { data: row, error } = await db
        .from("electrical_simulation_results")
        .insert({
          project_id: data.projectId,
          simulation_type: computed.simulationType,
          standard: computed.standard,
          input_data: data.study as unknown as Json,
          results: computed.results as unknown as Json,
          warnings: computed.warnings as unknown as Json,
          errors: [],
          computation_time_ms: computationTimeMs,
          created_by: context.userId,
        })
        .select("id")
        .single();
      if (error) throw dbError("runElectricalStudy", error);
      resultId = String(row.id);
    }

    return {
      ok: true as const,
      resultId,
      simulationType: computed.simulationType,
      standard: computed.standard,
      results: computed.results,
      warnings: computed.warnings,
      computationTimeMs,
    };
  });

export const listElectricalStudies = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) =>
    z
      .object({ projectId: z.string().uuid(), simulationType: z.string().max(40).optional() })
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    const db = context.supabase;
    let query = db
      .from("electrical_simulation_results")
      .select("id, simulation_type, standard, results, warnings, computation_time_ms, created_at");
    if (data.simulationType) query = query.eq("simulation_type", data.simulationType);

    const { data: rows, error } = await query
      .eq("project_id", data.projectId)
      .order("created_at", { ascending: false })
      .limit(100);
    if (error) throw dbError("listElectricalStudies", error);
    return rows ?? [];
  });

export const deleteElectricalStudy = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ id: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    const db = context.supabase;
    const { error } = await db.from("electrical_simulation_results").delete().eq("id", data.id);
    if (error) throw dbError("deleteElectricalStudy", error);
    return { ok: true as const };
  });
