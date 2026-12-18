// SCADA SUPERVISÓRIO — Server Functions & Multi-Tenant Authorization
// Standards: IEC 62443 (Security), Multi-tenant RLS isolation, ISA-18.2, ISA-101

import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import crypto from "node:crypto";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { AuthContext } from "@/integrations/supabase/auth-middleware";
import type { Json } from "@/integrations/supabase/types";
import type {
  HistoricalSample,
  HistorianAggregateResult,
  TagQuality,
  ProtocolDriver,
  ScadaReportType,
  ExtendedAlarmDefinition,
} from "./types";
import {
  verifyAuditChainIntegrity,
  AUDIT_TRAIL_GENESIS_HASH,
  type AuditChainRecord,
  type AuditVerificationResult,
} from "./audit-verifier";
import { calculateEnergyKwhTrapezoidal } from "./energy-calculator";

/** Erro de banco sem vazar detalhes internos (tabela, constraint) ao cliente. */
function scadaDbError(code: string, err: { code?: string; message?: string }): Error {
  console.error(`[scada] ${code}`, err.code ?? "", err.message ?? "");
  return new Error(`${code}: falha ao acessar o banco de dados.`);
}

export interface ScadaProjectContext {
  project: {
    id: string;
    name: string;
    description: string | null;
    tenantId: string;
    status: string;
    updatedAt: string;
  };
  diagramId: string | null;
  version: number;
  isDemo: boolean;
  canvasData?: Json;
}

export interface AccessibleScadaProjectItem {
  id: string;
  name: string;
  description: string | null;
  tenantId: string;
  updatedAt: string;
}

/**
 * Validates whether the authenticated user has access to the specified project.
 * Enforces multi-tenant isolation and rejects read-only `viewer` mutations when requireWrite is set.
 */
export async function authorizeProjectAccess(
  authCtx: AuthContext,
  projectId: string,
  options?: { requireWrite?: boolean },
): Promise<{ tenantId: string; projectName: string; role: string | null }> {
  const { supabase, userId } = authCtx;
  if (!userId) {
    throw new Error("UNAUTHORIZED: Autenticação obrigatória para acessar o SCADA.");
  }

  const { data: project, error: pErr } = await supabase
    .from("projects")
    .select("id, name, tenant_id, created_by")
    .eq("id", projectId)
    .maybeSingle();

  if (pErr) {
    console.error("[scada.functions] project lookup error:", pErr.message);
    throw new Error("DB_ERROR: Falha ao verificar permissão do projeto.");
  }

  if (!project) {
    throw new Error("NOT_FOUND: Projeto não encontrado no sistema.");
  }

  const { data: membership } = await supabase
    .from("tenant_memberships")
    .select("role")
    .eq("tenant_id", project.tenant_id)
    .eq("user_id", userId)
    .maybeSingle();

  const { data: profile } = await supabase
    .from("profiles")
    .select("tenant_id")
    .eq("id", userId)
    .maybeSingle();

  const isMember = Boolean(membership);
  const isOwner = project.created_by === userId;
  const isSameProfileTenant = profile?.tenant_id === project.tenant_id;

  if (!isMember && !isOwner && !isSameProfileTenant) {
    throw new Error(
      "FORBIDDEN: Violação de fronteira multi-tenant. Usuário não possui acesso ao projeto.",
    );
  }

  if (options?.requireWrite && !isOwner && (!membership?.role || membership.role === "viewer")) {
    throw new Error(
      "FORBIDDEN: Usuários com papel viewer não têm permissão de escrita operacional no SCADA.",
    );
  }

  return {
    tenantId: project.tenant_id,
    projectName: project.name,
    role: membership?.role ?? (isOwner ? "owner" : null),
  };
}

function parseSafeIsoTimestamp(input: string | number): string {
  const epoch = typeof input === "number" ? input : Date.parse(input);
  if (!Number.isFinite(epoch)) {
    throw new Error("INVALID_TIMESTAMP: Timestamp inválido na amostra SCADA.");
  }
  return new Date(epoch).toISOString();
}

/**
 * Resolves and authorizes project context for SCADA operations server-side.
 * Rejects unauthorized tenant cross-access with 403 Forbidden.
 */
export const resolveScadaProjectContext = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) => z.object({ projectId: z.guid() }).parse(d))
  .handler(async ({ data, context }): Promise<ScadaProjectContext> => {
    const authCtx = context as unknown as AuthContext;
    const { supabase, userId } = authCtx;

    if (!userId) {
      throw new Error("UNAUTHORIZED: Autenticação obrigatória para acessar o SCADA.");
    }

    // 1. Fetch project from Supabase with RLS context
    const { data: project, error: pErr } = await supabase
      .from("projects")
      .select("id, name, description, tenant_id, created_by, status, updated_at")
      .eq("id", data.projectId)
      .maybeSingle();

    if (pErr) {
      throw scadaDbError("DB_ERROR", pErr);
    }

    if (!project) {
      throw new Error("NOT_FOUND: Projeto não encontrado no sistema.");
    }

    // 2. Validate tenant membership server-side (prevent cross-tenant access)
    const { data: membership, error: mErr } = await supabase
      .from("tenant_memberships")
      .select("role")
      .eq("tenant_id", project.tenant_id)
      .eq("user_id", userId)
      .maybeSingle();

    if (mErr) {
      throw scadaDbError("SECURITY_CHECK_ERROR", mErr);
    }

    const { data: profile } = await supabase
      .from("profiles")
      .select("tenant_id")
      .eq("id", userId)
      .maybeSingle();

    const isMember = Boolean(membership);
    const isOwner = project.created_by === userId;
    const isSameProfileTenant = profile?.tenant_id === project.tenant_id;

    if (!isMember && !isOwner && !isSameProfileTenant) {
      throw new Error(
        "FORBIDDEN: Violação de fronteira multi-tenant. Usuário não possui acesso ao projeto.",
      );
    }

    // 3. Fetch latest diagram snapshot if available
    const { data: diagram } = await supabase
      .from("diagrams")
      .select("id, version, updated_at, canvas_data")
      .eq("project_id", project.id)
      .order("updated_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    return {
      project: {
        id: project.id,
        name: project.name,
        description: project.description,
        tenantId: project.tenant_id,
        status: project.status,
        updatedAt: project.updated_at,
      },
      diagramId: diagram?.id ?? null,
      version: diagram?.version ?? 1,
      isDemo: false,
      canvasData: diagram?.canvas_data,
    };
  });

/**
 * Lists all projects in the authenticated user's tenant for SCADA selection.
 */
export const listAccessibleScadaProjects = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<AccessibleScadaProjectItem[]> => {
    const authCtx = context as unknown as AuthContext;
    const { supabase, userId } = authCtx;

    if (!userId) {
      throw new Error("UNAUTHORIZED: Autenticação obrigatória.");
    }

    const { data: projects, error } = await supabase
      .from("projects")
      .select("id, name, description, tenant_id, updated_at")
      .order("updated_at", { ascending: false })
      .limit(50);

    if (error) {
      throw scadaDbError("DB_ERROR", error);
    }

    return (projects ?? []).map((p) => ({
      id: p.id,
      name: p.name,
      description: p.description,
      tenantId: p.tenant_id,
      updatedAt: p.updated_at,
    }));
  });

/**
 * Ingests a batch of telemetry samples into the persistent historian table (tag_samples).
 */
export const MAX_HISTORIAN_BATCH = 500;

export const ingestTagSamplesBatch = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) =>
    z
      .object({
        projectId: z.guid(),
        samples: z
          .array(
            z.object({
              tagName: z.string().min(1).max(128),
              value: z.number().finite(),
              quality: z
                .enum(["GOOD", "BAD", "UNCERTAIN", "STALE", "NOT_CONNECTED", "FORCED"])
                .default("GOOD"),
              // Origem é obrigatória: simulado nunca se mistura com real no histórico.
              source: z.enum([
                "SIMULATION",
                "INTERNAL_RUNTIME",
                "OPC_UA",
                "MODBUS_TCP",
                "MQTT",
                "IOT",
                "IMPORTED",
              ]),
              unit: z.string().max(16).optional(),
              equipmentId: z.string().max(128).optional(),
              sampledAt: z.union([z.string(), z.number()]),
              receivedAt: z.union([z.string(), z.number()]).optional(),
              sequenceNumber: z.number().int().nonnegative().optional(),
            }),
          )
          .max(MAX_HISTORIAN_BATCH),
      })
      .parse(d),
  )
  .handler(async ({ data, context }): Promise<{ inserted: number; success: boolean }> => {
    const authCtx = context as unknown as AuthContext;
    await authorizeProjectAccess(authCtx, data.projectId, { requireWrite: true });

    if (data.samples.length === 0) {
      return { inserted: 0, success: true };
    }

    const { supabase } = authCtx;
    const rows = data.samples.map((s) => ({
      project_id: data.projectId,
      tag_name: s.tagName,
      value: s.value,
      quality: s.quality,
      source: s.source,
      unit: s.unit ?? null,
      equipment_id: s.equipmentId ?? null,
      sequence_number: s.sequenceNumber ?? null,
      sampled_at: parseSafeIsoTimestamp(s.sampledAt),
      received_at:
        s.receivedAt !== undefined ? parseSafeIsoTimestamp(s.receivedAt) : new Date().toISOString(),
    }));

    // Colunas novas (origem/unidade) ainda fora dos tipos gerados.
    const { error } = await supabase.from("tag_samples").insert(rows);

    if (error) {
      console.error("[scada.historian] insert falhou:", error.code, error.message);
      throw new Error("HISTORIAN_INGESTION_ERROR: falha ao gravar o histórico.");
    }

    return { inserted: rows.length, success: true };
  });

/**
 * Queries historical time-series samples with range, quality filters, and aggregate statistics.
 */
export const queryHistorianRange = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) =>
    z
      .object({
        projectId: z.guid(),
        tagNames: z.array(z.string()).default([]),
        startTime: z.string(),
        endTime: z.string(),
        limit: z.number().min(1).max(20000).default(5000),
        downsampleMinutes: z.number().optional(),
        qualityFilter: z.array(z.string()).optional(),
      })
      .parse(d),
  )
  .handler(async ({ data, context }): Promise<Record<string, HistorianAggregateResult>> => {
    const authCtx = context as unknown as AuthContext;
    await authorizeProjectAccess(authCtx, data.projectId);

    const startEpoch = Date.parse(data.startTime);
    const endEpoch = Date.parse(data.endTime);
    if (!Number.isFinite(startEpoch) || !Number.isFinite(endEpoch) || startEpoch > endEpoch) {
      throw new Error("INVALID_RANGE: Intervalo startTime/endTime inválido.");
    }

    let rawRows: Array<{
      tag_name: string;
      value: number;
      quality: string;
      sampled_at: string;
    }> = [];

    {
      const { supabase } = authCtx;
      let query = supabase
        .from("tag_samples")
        .select("tag_name, value, quality, sampled_at")
        .eq("project_id", data.projectId)
        .gte("sampled_at", new Date(startEpoch).toISOString())
        .lte("sampled_at", new Date(endEpoch).toISOString())
        .order("sampled_at", { ascending: true })
        .limit(data.limit);

      if (data.tagNames.length > 0) {
        query = query.in("tag_name", data.tagNames);
      }

      const { data: rows, error } = await query;
      if (error) {
        throw scadaDbError("HISTORIAN_QUERY_ERROR", error);
      }
      rawRows = (rows as typeof rawRows) || [];
    }

    // Group and calculate statistics
    const grouped: Record<string, typeof rawRows> = {};
    for (const row of rawRows) {
      if (!grouped[row.tag_name]) {
        grouped[row.tag_name] = [];
      }
      grouped[row.tag_name].push(row);
    }

    const results: Record<string, HistorianAggregateResult> = {};

    for (const [tagName, items] of Object.entries(grouped)) {
      if (items.length === 0) continue;

      let min = Number.MAX_VALUE;
      let max = -Number.MAX_VALUE;
      let sum = 0;
      const validValues: number[] = [];
      const samplePoints: Array<{ timestamp: number; value: number; quality: TagQuality }> = [];

      for (const item of items) {
        const t = new Date(item.sampled_at).getTime();
        const v = item.value;
        const q = (item.quality as TagQuality) || "GOOD";

        if (v < min) min = v;
        if (v > max) max = v;
        sum += v;
        validValues.push(v);

        samplePoints.push({ timestamp: t, value: v, quality: q });
      }

      const avg = sum / validValues.length;
      const variance =
        validValues.reduce((acc, curr) => acc + Math.pow(curr - avg, 2), 0) / validValues.length;
      const stdDev = Math.sqrt(variance);

      // Optional downsampling into uniform minute buckets
      let finalSamples = samplePoints;
      if (data.downsampleMinutes && data.downsampleMinutes > 0) {
        const bucketMs = data.downsampleMinutes * 60 * 1000;
        const bucketMap = new Map<number, { sum: number; count: number; quality: TagQuality }>();

        for (const sp of samplePoints) {
          const bucketKey = Math.floor(sp.timestamp / bucketMs) * bucketMs;
          const existing = bucketMap.get(bucketKey);
          if (existing) {
            existing.sum += sp.value;
            existing.count += 1;
            if (sp.quality !== "GOOD") existing.quality = sp.quality;
          } else {
            bucketMap.set(bucketKey, { sum: sp.value, count: 1, quality: sp.quality });
          }
        }

        finalSamples = Array.from(bucketMap.entries())
          .map(([ts, b]) => ({
            timestamp: ts,
            value: Math.round((b.sum / b.count) * 100) / 100,
            quality: b.quality,
          }))
          .sort((a, b) => a.timestamp - b.timestamp);
      }

      results[tagName] = {
        tagName,
        unit: "",
        source: "INTERNAL_RUNTIME",
        sampleCount: items.length,
        min: min === Number.MAX_VALUE ? 0 : Math.round(min * 100) / 100,
        max: max === -Number.MAX_VALUE ? 0 : Math.round(max * 100) / 100,
        avg: Math.round(avg * 100) / 100,
        stdDev: Math.round(stdDev * 100) / 100,
        firstTimestamp: samplePoints[0]?.timestamp ?? startEpoch,
        lastTimestamp: samplePoints[samplePoints.length - 1]?.timestamp ?? endEpoch,
        samples: finalSamples,
      };
    }

    return results;
  });

/**
 * Saves/updates alarm definitions in alarm_configs table.
 */
export const saveProjectAlarmConfigs = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) =>
    z
      .object({
        projectId: z.guid(),
        configs: z.array(
          z.object({
            id: z.string(),
            tagName: z.string(),
            description: z.string(),
            alarmClass: z.string(),
            severity: z.string(),
            equipmentType: z.string().optional(),
            area: z.string().optional(),
            location: z.string().optional(),
            highHigh: z.number().nullable().optional(),
            high: z.number().nullable().optional(),
            low: z.number().nullable().optional(),
            lowLow: z.number().nullable().optional(),
            deadband: z.number().nullable().optional(),
            delayMs: z.number().default(0),
            autoClear: z.boolean().default(false),
            requireAck: z.boolean().default(true),
          }),
        ),
      })
      .parse(d),
  )
  .handler(async ({ data, context }): Promise<{ success: boolean; count: number }> => {
    const authCtx = context as unknown as AuthContext;
    await authorizeProjectAccess(authCtx, data.projectId, { requireWrite: true });

    const { supabase } = authCtx;
    for (const c of data.configs) {
      const cat = c.alarmClass.toLowerCase();
      const validCategory: "process" | "equipment" | "safety" | "communication" =
        cat === "equipment"
          ? "equipment"
          : cat === "safety_indication" || cat === "safety"
            ? "safety"
            : cat === "communication"
              ? "communication"
              : "process";

      const sev = c.severity.toLowerCase();
      const validSeverity: "critical" | "high" | "medium" | "low" | "info" =
        sev === "critical"
          ? "critical"
          : sev === "high" || sev === "warning"
            ? "high"
            : sev === "medium"
              ? "medium"
              : sev === "low"
                ? "low"
                : "info";

      const payload = {
        project_id: data.projectId,
        tag_name: c.tagName,
        description: c.description,
        category: validCategory,
        severity: validSeverity,
        equipment_type: c.equipmentType || "GENERAL",
        area: c.area || "GERAL",
        location: c.location || "PLANTA",
        high_high_limit: c.highHigh ?? null,
        high_limit: c.high ?? null,
        low_limit: c.low ?? null,
        low_low_limit: c.lowLow ?? null,
        deadband: c.deadband ?? 0,
        delay_ms: c.delayMs,
        auto_clear: c.autoClear,
        require_acknowledgment: c.requireAck,
      };

      await supabase.from("alarm_configs").upsert(payload, { onConflict: "project_id,tag_name" });
    }

    return { success: true, count: data.configs.length };
  });

/**
 * Records an immutable audit log entry with cryptographically linked hash chain (SHA-256).
 */
export const recordScadaAuditEvent = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) =>
    z
      .object({
        projectId: z.guid(),
        category: z.string(),
        action: z.string(),
        details: z.record(z.string(), z.unknown()),
        resourceId: z.string().optional(),
        resourceType: z.string().default("scada"),
      })
      .parse(d),
  )
  .handler(async ({ data, context }): Promise<{ success: boolean; chainHash: string }> => {
    const authCtx = context as unknown as AuthContext;
    const { tenantId } = await authorizeProjectAccess(authCtx, data.projectId, {
      requireWrite: true,
    });

    // audit_logs não aceita INSERT do cliente: o servidor grava (service role).
    const { appendAuditEntries } = await import("./audit-append.server");
    const { lastHash: chainHash } = await appendAuditEntries(tenantId, authCtx.userId, [
      {
        action: data.action,
        resourceId: data.resourceId ?? data.projectId,
        resourceType: data.resourceType,
        details: { ...data.details, category: data.category, projectId: data.projectId },
      },
    ]);
    return { success: true, chainHash };
  });

/**
 * Cryptographically verifies the audit log chain integrity for the specified project/tenant.
 */
export const verifyProjectAuditChain = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) =>
    z
      .object({
        projectId: z.guid(),
        limit: z.number().min(1).max(5000).default(500),
      })
      .parse(d),
  )
  .handler(async ({ data, context }): Promise<AuditVerificationResult> => {
    const authCtx = context as unknown as AuthContext;
    const { tenantId } = await authorizeProjectAccess(authCtx, data.projectId);

    const { supabase } = authCtx;
    const { data: logs, error } = await supabase
      .from("audit_logs")
      .select(
        "id, tenant_id, user_id, action, resource_id, resource_type, details, previous_hash, chain_hash, created_at",
      )
      .eq("tenant_id", tenantId)
      .order("created_at", { ascending: true })
      .limit(data.limit);

    if (error) {
      throw scadaDbError("AUDIT_VERIFICATION_QUERY_ERROR", error);
    }

    const records: AuditChainRecord[] = (logs ?? []).map((l) => ({
      id: l.id,
      tenant_id: l.tenant_id ?? tenantId,
      user_id: l.user_id ?? "SYSTEM",
      action: l.action,
      resource_id: l.resource_id ?? undefined,
      resource_type: l.resource_type ?? undefined,
      details: l.details,
      previous_hash: l.previous_hash ?? AUDIT_TRAIL_GENESIS_HASH,
      chain_hash: l.chain_hash ?? "",
      created_at: l.created_at,
    }));

    return verifyAuditChainIntegrity(records);
  });
