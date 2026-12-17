import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { IS_PHYSICAL_CONTROL_ALLOWED } from "@/lib/edge/protocol-classification";
import { logSecurityEvent } from "@/lib/security/security-audit-log.server";
import { dbErrorMessage } from "@/lib/security/db-error";

export const listIotDevices = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { supabase } = context;
    const { data, error } = await supabase
      .from("iot_devices")
      .select("id, device_external_id, name, kind, metadata, created_at")
      .order("created_at", { ascending: false });
    if (error) return { ok: false as const, error: dbErrorMessage("listIotDevices", error) };
    return { ok: true as const, devices: data ?? [] };
  });

const IotReadingRowSchema = z.object({
  id: z.string(),
  device_id: z.string().nullable(),
  value: z.number(),
  quality: z.string(),
  timestamp: z.string(),
  ttl_ms: z.number().nullable().optional(),
  metric: z.string().nullable().optional().default(null),
  unit: z.string().nullable().optional().default(null),
});

export const getLatestReadings = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i) =>
    z
      .object({
        deviceId: z.string().uuid().optional(),
        /** Grandeza de um dispositivo com várias (ex.: bancada Arduino: A0, out.D4). */
        metric: z
          .string()
          .regex(/^[A-Za-z0-9_.:-]{1,48}$/)
          .optional(),
        limit: z.number().min(1).max(500).default(100),
      })
      .parse(i),
  )
  .handler(async ({ data, context }) => {
    // metric/unit ainda fora dos tipos gerados: consulta sem genérico, saída validada.
    const db = context.supabase;
    const run = (withMetric: boolean) => {
      let q = db
        .from("iot_readings")
        .select(
          withMetric
            ? "id, device_id, value, quality, timestamp, ttl_ms, metric, unit"
            : "id, device_id, value, quality, timestamp, ttl_ms",
        )
        .order("timestamp", { ascending: false })
        .limit(data.limit);
      if (data.deviceId) q = q.eq("device_id", data.deviceId);
      if (withMetric && data.metric) q = q.eq("metric", data.metric);
      return q;
    };
    let res = await run(true);
    // Banco sem as colunas novas (migration pendente): segue sem grandeza.
    if (res.error?.code === "42703") res = await run(false);
    if (res.error) return { ok: false as const, error: res.error.message };
    const parsed = z.array(IotReadingRowSchema).safeParse(res.data ?? []);
    if (!parsed.success) return { ok: false as const, error: "Resposta inválida do banco." };
    return { ok: true as const, readings: parsed.data.reverse() };
  });

export const listIotAlerts = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { supabase } = context;
    const { data, error } = await supabase
      .from("iot_alerts")
      .select("id, device_id, level, message, value, timestamp, is_resolved, created_at")
      .order("timestamp", { ascending: false })
      .limit(50);
    if (error) return { ok: false as const, error: dbErrorMessage("listIotAlerts", error) };
    return { ok: true as const, alerts: data ?? [] };
  });

export const acknowledgeAlert = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i) => z.object({ alertId: z.string().uuid() }).parse(i))
  .handler(async ({ data, context }) => {
    const { userId } = context;
    const { data: alert, error: alertError } = await supabaseAdmin
      .from("iot_alerts")
      .select("id, device_id")
      .eq("id", data.alertId)
      .maybeSingle();
    if (alertError)
      return { ok: false as const, error: dbErrorMessage("acknowledgeAlert", alertError) };
    if (!alert?.device_id) return { ok: false as const, error: "not_found" };

    const { data: device, error: deviceError } = await supabaseAdmin
      .from("iot_devices")
      .select("tenant_id")
      .eq("id", alert.device_id)
      .maybeSingle();
    if (deviceError)
      return { ok: false as const, error: dbErrorMessage("acknowledgeAlert", deviceError) };
    if (!device?.tenant_id) return { ok: false as const, error: "not_found" };

    const { data: membership, error: membershipError } = await supabaseAdmin
      .from("tenant_memberships")
      .select("role")
      .eq("tenant_id", device.tenant_id)
      .eq("user_id", userId)
      .maybeSingle();
    if (membershipError)
      return { ok: false as const, error: dbErrorMessage("acknowledgeAlert", membershipError) };
    if (!membership) return { ok: false as const, error: "forbidden" };

    const { error } = await supabaseAdmin
      .from("iot_alerts")
      .update({ is_resolved: true })
      .eq("id", data.alertId);
    if (error) return { ok: false as const, error: dbErrorMessage("acknowledgeAlert", error) };
    return { ok: true as const };
  });

export const enqueueIotCommand = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i) =>
    z
      .object({
        deviceExternalId: z.string().min(1).max(128),
        command: z.string().min(1).max(64),
        payload: z.record(z.string(), z.unknown()).default({}),
        watchdogMs: z.number().min(500).max(60_000).default(5000),
      })
      .parse(i),
  )
  .handler(async ({ data, context }) => {
    const { userId } = context;
    if (!IS_PHYSICAL_CONTROL_ALLOWED) {
      logSecurityEvent({
        category: "RBAC_DENIED",
        severity: "CRITICAL",
        route: "iot/enqueueIotCommand",
        actorId: userId,
        reason: `PHYSICAL_CONTROL_BLOCKED: Tentativa de envio de comando físico (${data.command}) para ${data.deviceExternalId}.`,
      });
      return {
        ok: false as const,
        error:
          "PHYSICAL_CONTROL_BLOCKED: Envio de comandos físicos para PLCs/CLPs está permanentemente bloqueado (IS_PHYSICAL_CONTROL_ALLOWED = false).",
      };
    }

    const { data: profile, error: profileError } = await supabaseAdmin
      .from("profiles")
      .select("tenant_id")
      .eq("id", userId)
      .maybeSingle();
    if (profileError)
      return { ok: false as const, error: dbErrorMessage("enqueueIotCommand", profileError) };
    if (!profile?.tenant_id) return { ok: false as const, error: "no_tenant" };

    const { data: membership, error: membershipError } = await supabaseAdmin
      .from("tenant_memberships")
      .select("role")
      .eq("tenant_id", profile.tenant_id)
      .eq("user_id", userId)
      .maybeSingle();
    if (membershipError)
      return { ok: false as const, error: dbErrorMessage("enqueueIotCommand", membershipError) };
    if (!membership || !["owner", "admin", "engineer"].includes(membership.role)) {
      return { ok: false as const, error: "forbidden" };
    }

    const { data: device, error: deviceError } = await supabaseAdmin
      .from("iot_devices")
      .select("device_external_id")
      .eq("tenant_id", profile.tenant_id)
      .eq("device_external_id", data.deviceExternalId)
      .maybeSingle();
    if (deviceError)
      return { ok: false as const, error: dbErrorMessage("enqueueIotCommand", deviceError) };
    if (!device) return { ok: false as const, error: "device_not_found" };

    const commandExternalId = crypto.randomUUID().replace(/-/g, "").slice(0, 16);
    const payload = JSON.parse(JSON.stringify(data.payload ?? {}));
    const expiresAt = new Date(Date.now() + data.watchdogMs).toISOString();

    const { data: inserted, error } = await supabaseAdmin
      .from("iot_command_log")
      .insert({
        command_id: commandExternalId,
        tenant_id: profile.tenant_id,
        target_device: data.deviceExternalId,
        command: data.command,
        payload,
        requested_by: userId,
        watchdog_timeout_ms: data.watchdogMs,
        fail_safe_on_timeout: true,
        expires_at: expiresAt,
        // Colunas NOT NULL sem default (a tipagem estrita revelou a ausência):
        // sem elas o INSERT falhava com violação de NOT NULL.
        requested_at: new Date().toISOString(),
        state: "PENDING",
      })
      .select("id")
      .single();
    if (error) return { ok: false as const, error: dbErrorMessage("enqueueIotCommand", error) };

    return {
      ok: true as const,
      result: {
        ok: true,
        command_id: inserted.id,
        command_external_id: commandExternalId,
      },
    };
  });

export const checkRealtimeFeature = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { supabase, userId } = context;
    const { data: profile, error: profileError } = await supabase
      .from("profiles")
      .select("tenant_id")
      .eq("id", userId)
      .maybeSingle();
    if (profileError)
      return {
        ok: false as const,
        error: dbErrorMessage("checkRealtimeFeature", profileError),
        enabled: false,
      };
    if (!profile?.tenant_id) return { ok: true as const, enabled: false };

    const { data: tenant, error: tenantError } = await supabase
      .from("tenants")
      .select("plan")
      .eq("id", profile.tenant_id)
      .maybeSingle();
    if (tenantError)
      return {
        ok: false as const,
        error: dbErrorMessage("checkRealtimeFeature", tenantError),
        enabled: false,
      };

    const { data: limits, error: limitsError } = await supabase
      .from("plan_limits")
      .select("features")
      .eq("plan", tenant?.plan ?? "free")
      .maybeSingle();
    if (limitsError)
      return {
        ok: false as const,
        error: dbErrorMessage("checkRealtimeFeature", limitsError),
        enabled: false,
      };

    const features = Array.isArray(limits?.features) ? limits.features : [];
    const enabled = features.includes("realtime") || features.includes("all_features");
    return { ok: true as const, enabled };
  });

// === API key for IoT ingestion ===
export const createIotApiKey = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i) => z.object({ name: z.string().min(1).max(64) }).parse(i))
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;

    const { data: profile } = await supabase
      .from("profiles")
      .select("tenant_id")
      .eq("id", userId)
      .single();
    if (!profile?.tenant_id) return { ok: false as const, error: "no_tenant" };

    const raw = `iot_${crypto.randomUUID().replace(/-/g, "")}${crypto.randomUUID().replace(/-/g, "")}`;
    const enc = new TextEncoder().encode(raw);
    const hashBuf = await crypto.subtle.digest("SHA-256", enc);
    const hashHex = Array.from(new Uint8Array(hashBuf))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");

    const { error } = await supabase.from("api_keys").insert({
      tenant_id: profile.tenant_id,
      user_id: userId,
      name: data.name,
      prefix: raw.slice(0, 12),
      key_hash: hashHex,
      scopes: ["iot:ingest"],
      is_active: true,
    });
    if (error) return { ok: false as const, error: dbErrorMessage("createIotApiKey", error) };
    return { ok: true as const, apiKey: raw };
  });

// === Telemetria agregada para Dashboard ===
export const getDashboardTelemetry = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i) =>
    z
      .object({
        projectId: z.string().uuid().optional(),
        hours: z.number().min(1).max(720).default(24), // até 30 dias
        tagPatterns: z
          .array(z.string())
          .default([
            "energy",
            "power",
            "consumption",
            "production",
            "count",
            "output",
            "temperature",
            "temp",
          ]),
      })
      .parse(i),
  )
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;

    // Buscar tenant do usuário
    const { data: profile, error: profileError } = await supabase
      .from("profiles")
      .select("tenant_id")
      .eq("id", userId)
      .maybeSingle();
    if (profileError || !profile?.tenant_id) {
      return { ok: false as const, error: "no_tenant" };
    }

    // Buscar projetos do tenant (ou projeto específico)
    let projectsQuery = supabase.from("projects").select("id").eq("tenant_id", profile.tenant_id);
    if (data.projectId) {
      projectsQuery = projectsQuery.eq("id", data.projectId);
    }
    const { data: projects, error: projectsError } = await projectsQuery;
    if (projectsError)
      return { ok: false as const, error: dbErrorMessage("getDashboardTelemetry", projectsError) };
    const projectIds = (projects ?? []).map((p) => p.id);
    if (projectIds.length === 0) {
      return { ok: true as const, series: {} };
    }

    // Janela de tempo
    const since = new Date(Date.now() - data.hours * 60 * 60 * 1000).toISOString();

    // Query tag_samples com ILIKE patterns sanitizados contra PostgREST filter injection
    const sanitizedPatterns = data.tagPatterns
      .map((p) => p.replace(/[^a-zA-Z0-9_.\-:[\]\s]/g, "").trim())
      .filter((p) => p.length > 0)
      .slice(0, 20);
    if (sanitizedPatterns.length === 0) {
      return { ok: true as const, series: {} };
    }
    const orFilters = sanitizedPatterns.map((p) => `tag_name.ilike.%${p}%`).join(",");
    const { data: samples, error: samplesError } = await supabase
      .from("tag_samples")
      .select("project_id, tag_name, value, sampled_at")
      .in("project_id", projectIds)
      .gte("sampled_at", since)
      .or(orFilters)
      .order("sampled_at", { ascending: true })
      .limit(5000);

    if (samplesError)
      return { ok: false as const, error: dbErrorMessage("getDashboardTelemetry", samplesError) };

    // Agregar por tag_name e bucket de tempo (1 hora)
    const bucketMs = 60 * 60 * 1000; // 1 hora
    const seriesMap = new Map<string, Map<number, { sum: number; count: number }>>();

    for (const s of samples ?? []) {
      const ts = new Date(s.sampled_at).getTime();
      const bucket = Math.floor(ts / bucketMs) * bucketMs;
      if (!seriesMap.has(s.tag_name)) seriesMap.set(s.tag_name, new Map());
      const bucketMap = seriesMap.get(s.tag_name)!;
      const existing = bucketMap.get(bucket) ?? { sum: 0, count: 0 };
      existing.sum += s.value;
      existing.count += 1;
      bucketMap.set(bucket, existing);
    }

    // Converter para array ordenado por timestamp
    const series: Record<string, Array<{ timestamp: string; value: number }>> = {};
    for (const [tagName, buckets] of seriesMap) {
      series[tagName] = Array.from(buckets.entries())
        .sort(([a], [b]) => a - b)
        .map(([bucket, { sum, count }]) => ({
          timestamp: new Date(bucket).toISOString(),
          value: count > 0 ? sum / count : 0,
        }));
    }

    return { ok: true as const, series };
  });
