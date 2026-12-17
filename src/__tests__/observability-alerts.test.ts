import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import {
  AiTokenWindow,
  __resetObservabilityForTests,
  aiTokensAlertThreshold,
  checkObservabilityConfig,
  isProductionEnv,
  recordAiTokens,
  reportAiProviderFailure,
  reportObservabilityOnStartup,
  DEFAULT_AI_TOKENS_PER_HOUR_ALERT,
} from "@/lib/telemetry-alerts";
import {
  clearCapturedErrorEvents,
  getCapturedErrorEvents,
  setErrorTelemetryTransport,
} from "@/lib/error-capture";
import { dbError } from "@/lib/security/db-error";

const DSN = "https://abc123@o42.ingest.us.sentry.io/7";
const MIN = 60_000;

beforeEach(() => {
  __resetObservabilityForTests();
  clearCapturedErrorEvents();
  // Nenhum envio real durante os testes.
  setErrorTelemetryTransport(() => undefined);
});

afterEach(() => {
  setErrorTelemetryTransport(null);
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe("configuração do Sentry", () => {
  it("produção pela Vercel ou por NODE_ENV fora dela", () => {
    expect(isProductionEnv({ VERCEL_ENV: "production" })).toBe(true);
    expect(isProductionEnv({ VERCEL_ENV: "preview", NODE_ENV: "production" })).toBe(false);
    expect(isProductionEnv({ NODE_ENV: "production" })).toBe(true);
  });

  it("aponta DSN ausente, inválido e falta do DSN do navegador", () => {
    expect(checkObservabilityConfig({}).problems[0]).toMatch(/SENTRY_DSN ausente/);
    expect(checkObservabilityConfig({ SENTRY_DSN: "nao-e-url" }).problems[0]).toMatch(/inválido/);
    const onlyServer = checkObservabilityConfig({ SENTRY_DSN: DSN });
    expect(onlyServer.sentryConfigured).toBe(true);
    expect(onlyServer.problems).toEqual([
      "VITE_SENTRY_DSN ausente: erros do navegador não são enviados.",
    ]);
    expect(checkObservabilityConfig({ SENTRY_DSN: DSN, VITE_SENTRY_DSN: DSN }).problems).toEqual(
      [],
    );
  });

  it("em produção sem DSN registra ERRO uma vez por instância", () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => undefined);
    reportObservabilityOnStartup({ VERCEL_ENV: "production" });
    reportObservabilityOnStartup({ VERCEL_ENV: "production" });
    expect(err).toHaveBeenCalledTimes(1);
    expect(String(err.mock.calls[0][0])).toContain('"event":"observability_missing"');
  });

  it("fora de produção não registra nada", () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => undefined);
    reportObservabilityOnStartup({ NODE_ENV: "development" });
    expect(err).not.toHaveBeenCalled();
  });
});

describe("alerta de custo de IA", () => {
  it("limite configurável, com padrão para valor ausente ou inválido", () => {
    expect(aiTokensAlertThreshold({})).toBe(DEFAULT_AI_TOKENS_PER_HOUR_ALERT);
    expect(aiTokensAlertThreshold({ AI_COST_ALERT_TOKENS_PER_HOUR: "-5" })).toBe(
      DEFAULT_AI_TOKENS_PER_HOUR_ALERT,
    );
    expect(aiTokensAlertThreshold({ AI_COST_ALERT_TOKENS_PER_HOUR: "5000" })).toBe(5000);
  });

  it("janela deslizante: alerta ao passar do limite, no máximo um por hora", () => {
    const w = new AiTokenWindow(1000);
    const t0 = 10 * 60 * MIN;
    expect(w.add(600, t0)).toBeNull();
    expect(w.add(500, t0 + 5 * MIN)).toBe(1100);
    expect(w.add(500, t0 + 10 * MIN)).toBeNull(); // já alertou nesta hora
    expect(w.windowTotal).toBe(1600);
  });

  it("tokens de mais de 60 min saem da janela", () => {
    const w = new AiTokenWindow(1000);
    const t0 = 5 * 60 * MIN;
    w.add(900, t0);
    expect(w.add(200, t0 + 61 * MIN)).toBeNull();
    expect(w.windowTotal).toBe(200);
  });

  it("ignora valores inválidos", () => {
    const w = new AiTokenWindow(10);
    expect(w.add(Number.NaN, 0)).toBeNull();
    expect(w.add(-50, 0)).toBeNull();
    expect(w.windowTotal).toBe(0);
  });

  it("recordAiTokens envia um aviso ao Sentry ao passar do limite", () => {
    vi.stubEnv("AI_COST_ALERT_TOKENS_PER_HOUR", "100");
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    recordAiTokens(60, { provider: "deepseek", task: "fast" }, 0);
    recordAiTokens(60, { provider: "deepseek", task: "fast" }, MIN);
    const events = getCapturedErrorEvents();
    expect(events).toHaveLength(1);
    expect(events[0].level).toBe("warning");
    expect(events[0].context.source).toBe("ai_cost_alert");
  });
});

describe("falhas que vão ao Sentry", () => {
  it("falha de todos os provedores de IA, exceto falta de chave e rajada", () => {
    reportAiProviderFailure({ code: "MISSING_KEY", provider: "deepseek", operation: "streamText" });
    reportAiProviderFailure({
      code: "RATE_LIMIT_429",
      provider: "gemini",
      operation: "generateJson",
    });
    expect(getCapturedErrorEvents()).toHaveLength(0);
    reportAiProviderFailure({
      code: "UPSTREAM_5XX",
      provider: "gemini",
      status: 503,
      operation: "generateJson",
    });
    expect(getCapturedErrorEvents()).toHaveLength(1);
  });

  it("dbError: só indisponibilidade e erro desconhecido, nunca negação de RLS", () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    dbError("op", { code: "42501", message: "permission denied for table x" });
    dbError("op", { code: "23505", message: "duplicate key" });
    expect(getCapturedErrorEvents()).toHaveLength(0);
    dbError("op", { code: "57014", message: "canceling statement due to timeout" });
    const events = getCapturedErrorEvents();
    expect(events).toHaveLength(1);
    expect(events[0].context.kind).toBe("UNAVAILABLE");
    // A mensagem crua do Postgres não vai ao Sentry.
    expect(JSON.stringify(events[0])).not.toContain("canceling statement");
  });

  it("o provedor de IA registra tokens e falhas", () => {
    const src = fs.readFileSync(path.resolve(__dirname, "../lib/ai/ai-provider.server.ts"), "utf8");
    expect(src.match(/recordAiTokens\(/g)).toHaveLength(2);
    expect(src.match(/reportAiProviderFailure\(/g)).toHaveLength(2);
  });

  it("CSP de produção permite enviar ao Sentry", () => {
    const vercel = fs.readFileSync(path.resolve(__dirname, "../../vercel.json"), "utf8");
    const connect = /connect-src ([^;]+);/.exec(vercel)?.[1] ?? "";
    expect(connect).toContain("https://*.ingest.us.sentry.io");
    expect(connect).toContain("https://*.ingest.sentry.io");
  });
});
