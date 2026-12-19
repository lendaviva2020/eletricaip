import {
  createClient,
  type RealtimeChannel,
  type SupabaseClient,
  type RealtimePostgresChangesPayload,
} from "@supabase/supabase-js";
import { useProjectStore, type TickPayload } from "./project-store";
import { useMotorControlStore } from "./simulation/motor-control-store";

const STORAGE_KEY = "eletricai.runtime.config";
const CHANNEL_NAME = "eletricai:runtime";

export interface RuntimeConfig {
  url: string;
  anonKey: string;
  channel?: string;
}

let client: SupabaseClient | null = null;
let channel: RealtimeChannel | null = null;
let localTimer: ReturnType<typeof setInterval> | null = null;
let localTick = 0;
/** Instante da varredura anterior — o ciclo exibido é MEDIDO, não sorteado. */
let lastScanAt = 0;
let scanAccumMs = 0;
let scanSamples = 0;

export function loadConfig(): RuntimeConfig | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? (JSON.parse(raw) as RuntimeConfig) : null;
  } catch {
    return null;
  }
}

export function saveConfig(cfg: RuntimeConfig): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(cfg));
}

export function clearConfig(): void {
  localStorage.removeItem(STORAGE_KEY);
}

export async function connectSupabase(cfg: RuntimeConfig): Promise<boolean> {
  await disconnect();
  const store = useProjectStore.getState();
  try {
    client = createClient(cfg.url, cfg.anonKey, {
      realtime: { params: { eventsPerSecond: 20 } },
      auth: { persistSession: false },
    });
    const channelName = cfg.channel || CHANNEL_NAME;
    channel = client.channel(channelName, { config: { broadcast: { self: false, ack: false } } });

    channel.on("broadcast", { event: "tick" }, ({ payload }) => {
      useProjectStore.getState().applyTick(payload as TickPayload);
    });

    channel.on(
      "postgres_changes",
      { event: "INSERT", schema: "public", table: "runtime_logs" },
      (msg: RealtimePostgresChangesPayload<Record<string, unknown>>) => {
        const r = msg.new as Record<string, unknown>;
        useProjectStore.getState().pushLog({
          t: new Date((r.ts as number) ?? Date.now()).toLocaleTimeString(),
          tag: (r.tag as string) ?? "RT",
          msg: (r.message as string) ?? "",
          lvl: (r.level as "info" | "warn" | "err" | "ok") ?? "info",
          channel:
            (r.channel as
              | "Logs"
              | "Alarmes"
              | "IA"
              | "Eventos"
              | "OPC-UA"
              | "Modbus"
              | "Runtime"
              | "Terminal") ?? "Logs",
        });
      },
    );

    await new Promise<void>((resolve, reject) => {
      channel!.subscribe((status) => {
        if (status === "SUBSCRIBED") {
          store.setRuntime({ connected: true, source: "supabase", url: cfg.url, error: undefined });
          store.pushLog({
            t: new Date().toLocaleTimeString(),
            tag: "RT",
            msg: `Conectado · ${channelName}`,
            lvl: "ok",
            channel: "Runtime",
          });
          resolve();
        } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
          reject(new Error(`Realtime ${status}`));
        }
      });
      setTimeout(() => reject(new Error("Realtime timeout")), 8000);
    });
    saveConfig(cfg);
    return true;
  } catch (e: unknown) {
    const errorMessage = e instanceof Error ? e.message : "Unknown error";
    useProjectStore.getState().setRuntime({ connected: false, source: "off", error: errorMessage });
    useProjectStore.getState().pushLog({
      t: new Date().toLocaleTimeString(),
      tag: "RT",
      msg: `Falha: ${errorMessage}`,
      lvl: "err",
      channel: "Runtime",
    });
    await disconnect();
    throw e;
  }
}

export async function disconnect(): Promise<void> {
  if (channel) {
    await channel.unsubscribe();
    channel = null;
  }
  if (client) {
    await client.removeAllChannels();
    client = null;
  }
  if (localTimer) {
    clearInterval(localTimer);
    localTimer = null;
  }
  useProjectStore.getState().setRuntime({ connected: false, source: "off" });
}

// Simulador local (fonte "local", rotulado SIM) — publica os valores do modelo
// de motores do CCM (derivado do unifilar) quando não há runtime real. Não
// inventa sinais e não emite alarmes: a proteção fica no CCM supervisório.
export function startLocalSimulation(): void {
  if (localTimer) return;
  const store = useProjectStore.getState();
  store.setRuntime({ connected: true, source: "local", cycleMs: 50 });
  store.pushLog({
    t: new Date().toLocaleTimeString(),
    tag: "SIM",
    msg: "Simulador local iniciado (50 ms)",
    lvl: "ok",
    channel: "Runtime",
  });

  lastScanAt = performance.now();
  scanAccumMs = 0;
  scanSamples = 0;
  localTimer = setInterval(() => {
    localTick++;
    const nowScan = performance.now();
    const scanDtMs = nowScan - lastScanAt;
    scanAccumMs += scanDtMs;
    scanSamples += 1;
    lastScanAt = nowScan;
    const s = useProjectStore.getState();
    const tags: Record<string, number | boolean> = {};
    const params: Record<string, Record<string, string | number>> = {};
    const energized: Record<string, boolean> = {};
    const logs: import("./project-store").RuntimeLog[] = [];

    // Valores dos motores vêm do modelo de proteção do CCM (alimentado pelo
    // unifilar). Sem motor simulado, nada é publicado — nunca uma senoide de
    // exemplo (antes: 1450 rpm ±40, 14–18 A, nível e válvula inventados).
    const mcc = useMotorControlStore.getState();
    for (const m of mcc.fleet) {
      const d = mcc.drives[m.config.id];
      if (!d) continue;
      const tag = m.config.tag;
      tags[`${tag}.SPEED`] = Math.round(d.speed_rpm);
      tags[`${tag}.CURRENT`] = Math.round(d.current_A * 10) / 10;
      params[m.nodeId] = {
        Speed: `${Math.round(d.speed_rpm)} rpm`,
        I: `${d.current_A.toFixed(1)}A`,
      };
      energized[m.nodeId] = d.runState === "RUNNING" || d.runState === "STARTING";
    }

    if (localTick % 80 === 0 && scanSamples > 0) {
      const measuredCycleMs = scanAccumMs / scanSamples;
      logs.push({
        t: new Date().toLocaleTimeString(),
        tag: "SIM",
        msg: `Ciclo medido ${measuredCycleMs.toFixed(1)} ms (média de ${scanSamples} varreduras)`,
        lvl: measuredCycleMs > 75 ? ("warn" as const) : ("ok" as const),
        channel: "Logs" as const,
      });
      scanAccumMs = 0;
      scanSamples = 0;
    }

    s.applyTick({ ts: Date.now(), cycleMs: +scanDtMs.toFixed(1), tags, params, energized, logs });
  }, 50);
}

export function isLocalRunning(): boolean {
  return !!localTimer;
}

export async function autoConnect(): Promise<boolean> {
  const cfg = loadConfig();
  if (!cfg) return false;
  try {
    await connectSupabase(cfg);
    return true;
  } catch {
    return false;
  }
}
