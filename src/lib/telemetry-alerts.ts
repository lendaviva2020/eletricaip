/**
 * Observabilidade obrigatória e alertas de custo (E-7 da auditoria de
 * 2026-12-17).
 *
 * 1. `checkObservabilityConfig` — em produção, a falta de um DSN do Sentry
 *    válido é registrada como ERRO estruturado na partida do servidor
 *    (`event: "observability_missing"`). Não derruba o app: ficar fora do ar
 *    por falta de telemetria seria pior que ficar sem telemetria — mas o log
 *    de partida da Vercel passa a mostrar o problema em vermelho.
 * 2. `recordAiTokens` — janela deslizante de 60 min (um balde por minuto, O(1))
 *    dos tokens de IA consumidos NESTA instância. Passou do limite
 *    (`AI_COST_ALERT_TOKENS_PER_HOUR`, padrão 2 000 000) → um alerta por hora
 *    no log e no Sentry. É um sinal de anomalia (abuso, laço, prompt enorme);
 *    o limite de gasto real continua sendo o crédito mensal no banco.
 * 3. `reportAiProviderFailure` — falha de todos os provedores de IA vai ao
 *    Sentry (antes só ia para o console).
 */
import { captureException, parseSentryDsn } from "@/lib/error-capture";

type EnvLike = Readonly<Record<string, string | undefined>>;

function serverEnv(): EnvLike {
  return typeof process !== "undefined" && process.env ? process.env : {};
}

// ─── Configuração ──────────────────────────────────────────────────────────

export interface ObservabilityStatus {
  readonly production: boolean;
  readonly sentryConfigured: boolean;
  readonly problems: readonly string[];
}

/** Produção = deploy de produção da Vercel, ou NODE_ENV=production fora dela. */
export function isProductionEnv(env: EnvLike): boolean {
  if (env.VERCEL_ENV) return env.VERCEL_ENV === "production";
  return env.NODE_ENV === "production";
}

export function checkObservabilityConfig(env: EnvLike = serverEnv()): ObservabilityStatus {
  const production = isProductionEnv(env);
  const problems: string[] = [];
  const rawDsn = env.SENTRY_DSN || env.VITE_SENTRY_DSN;
  const sentryConfigured = parseSentryDsn(rawDsn) !== null;
  if (!rawDsn) {
    problems.push("SENTRY_DSN ausente: erros de produção não são enviados a nenhum serviço.");
  } else if (!sentryConfigured) {
    problems.push("SENTRY_DSN com formato inválido: erros não são enviados.");
  }
  if (rawDsn && !env.VITE_SENTRY_DSN) {
    problems.push("VITE_SENTRY_DSN ausente: erros do navegador não são enviados.");
  }
  return { production, sentryConfigured, problems };
}

let startupChecked = false;

/** Registra uma vez por instância os problemas de observabilidade em produção. */
export function reportObservabilityOnStartup(env: EnvLike = serverEnv()): ObservabilityStatus {
  const status = checkObservabilityConfig(env);
  if (startupChecked) return status;
  startupChecked = true;
  if (status.production && status.problems.length > 0) {
    console.error(
      JSON.stringify({
        level: "ERROR",
        event: "observability_missing",
        problems: status.problems,
      }),
    );
  }
  return status;
}

// ─── Custo de IA ───────────────────────────────────────────────────────────

export const DEFAULT_AI_TOKENS_PER_HOUR_ALERT = 2_000_000;
const WINDOW_MINUTES = 60;
const MINUTE_MS = 60_000;

export function aiTokensAlertThreshold(env: EnvLike = serverEnv()): number {
  const raw = Number(env.AI_COST_ALERT_TOKENS_PER_HOUR);
  return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : DEFAULT_AI_TOKENS_PER_HOUR_ALERT;
}

/** Janela deslizante de tokens por minuto. Estado por instância. */
export class AiTokenWindow {
  private readonly buckets = new Float64Array(WINDOW_MINUTES);
  private readonly bucketMinute = new Float64Array(WINDOW_MINUTES).fill(-1);
  private total = 0;
  private lastAlertMinute = Number.NEGATIVE_INFINITY;

  constructor(private readonly threshold: number) {}

  private expire(minute: number): void {
    for (let i = 0; i < WINDOW_MINUTES; i++) {
      const m = this.bucketMinute[i];
      if (m >= 0 && minute - m >= WINDOW_MINUTES) {
        this.total -= this.buckets[i];
        this.buckets[i] = 0;
        this.bucketMinute[i] = -1;
      }
    }
  }

  /**
   * Soma tokens e devolve o total da janela quando um alerta deve ser emitido
   * (no máximo um por hora), ou `null`.
   */
  add(tokens: number, nowMs: number): number | null {
    if (!Number.isFinite(tokens) || tokens <= 0) return null;
    const minute = Math.floor(nowMs / MINUTE_MS);
    this.expire(minute);
    const slot = minute % WINDOW_MINUTES;
    if (this.bucketMinute[slot] !== minute) {
      this.total -= this.buckets[slot];
      this.buckets[slot] = 0;
      this.bucketMinute[slot] = minute;
    }
    this.buckets[slot] += tokens;
    this.total += tokens;
    if (this.total > this.threshold && minute - this.lastAlertMinute >= WINDOW_MINUTES) {
      this.lastAlertMinute = minute;
      return this.total;
    }
    return null;
  }

  get windowTotal(): number {
    return this.total;
  }
}

let tokenWindow: AiTokenWindow | null = null;

/** Registra tokens consumidos por uma chamada de IA (servidor). Nunca lança. */
export function recordAiTokens(
  tokens: number,
  meta: { provider: string; model?: string; task?: string },
  nowMs: number = Date.now(),
): void {
  try {
    tokenWindow ??= new AiTokenWindow(aiTokensAlertThreshold());
    const alertTotal = tokenWindow.add(tokens, nowMs);
    if (alertTotal === null) return;
    const context = {
      source: "ai_cost_alert",
      tokensLastHour: alertTotal,
      threshold: aiTokensAlertThreshold(),
      provider: meta.provider,
      model: meta.model,
      task: meta.task,
    };
    console.warn(JSON.stringify({ level: "WARN", event: "ai_cost_alert", ...context }));
    captureException(
      new Error(`Consumo de IA acima do limite de alerta nesta instância (${alertTotal} tokens/h)`),
      context,
      "warning",
    );
  } catch {
    // A contabilidade de alerta nunca pode derrubar uma resposta de IA.
  }
}

/** Falha de TODOS os provedores de IA numa chamada → Sentry (sem conteúdo do prompt). */
export function reportAiProviderFailure(failure: {
  code: string;
  provider: string;
  status?: number;
  operation: "generateJson" | "streamText";
}): void {
  // Falta de chave é configuração (já aparece no banner); rajada é esperada.
  if (failure.code === "MISSING_KEY" || failure.code === "RATE_LIMIT_429") return;
  try {
    captureException(
      new Error(`IA indisponível: ${failure.code}`),
      { source: "ai_provider_failure", ...failure },
      "error",
    );
  } catch {
    // nunca propaga
  }
}

/** Só para testes. */
export function __resetObservabilityForTests(): void {
  startupChecked = false;
  tokenWindow = null;
}
