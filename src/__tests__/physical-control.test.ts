import { afterEach, describe, expect, it, vi } from "vitest";
import {
  isPhysicalActuationEnabled,
  isRuntimeFieldWriteAllowed,
  PHYSICAL_ACTUATION_DISABLED_MESSAGE,
  RUNTIME_FIELD_WRITE_DISABLED_MESSAGE,
} from "@/lib/safety/physical-control";
import { DEFAULT_BENCH_CONFIG } from "@/lib/hardware/bench-config";
import { evaluateOutputCommand, type LiveState } from "@/lib/hardware/command-guard";
import { BenchController } from "@/lib/hardware/serial/bench-controller";
import { RuntimeDaemon } from "@/lib/runtime/node/runtime-daemon";

const LIVE_OK: LiveState = {
  connected: true,
  telemetryAgeMs: 0,
  estop: false,
  inputsMask: 0,
  outputsMask: 0,
};

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("flag de acionamento físico (navegador)", () => {
  it("é desligada por padrão e só o literal 'true' habilita", () => {
    expect(isPhysicalActuationEnabled({})).toBe(false);
    expect(isPhysicalActuationEnabled(undefined)).toBe(false);
    for (const v of ["1", "TRUE", "true ", "yes", "on", ""]) {
      expect(isPhysicalActuationEnabled({ VITE_ENABLE_PHYSICAL_ACTUATION: v })).toBe(false);
    }
    expect(isPhysicalActuationEnabled({ VITE_ENABLE_PHYSICAL_ACTUATION: "true" })).toBe(true);
  });

  it("guarda de comando bloqueia LIGAR mesmo armada e com tudo em ordem", () => {
    const pin = DEFAULT_BENCH_CONFIG.outputs[0]!.pin;
    const d = evaluateOutputCommand({
      config: DEFAULT_BENCH_CONFIG,
      pin,
      desiredOn: true,
      live: LIVE_OK,
      armed: true,
      physicalActuationEnabled: false,
    });
    expect(d.allowed).toBe(false);
    expect(d.blocking[0]).toEqual({
      code: "PHYSICAL_ACTUATION_DISABLED",
      message: PHYSICAL_ACTUATION_DISABLED_MESSAGE,
    });
  });

  it("DESLIGAR continua permitido com a flag desligada", () => {
    const pin = DEFAULT_BENCH_CONFIG.outputs[0]!.pin;
    const d = evaluateOutputCommand({
      config: DEFAULT_BENCH_CONFIG,
      pin,
      desiredOn: false,
      live: LIVE_OK,
      armed: false,
      physicalActuationEnabled: false,
    });
    expect(d.allowed).toBe(true);
  });

  it("sem flag no ambiente do build, a guarda lê o padrão (desligado)", () => {
    vi.stubEnv("VITE_ENABLE_PHYSICAL_ACTUATION", "");
    const pin = DEFAULT_BENCH_CONFIG.outputs[0]!.pin;
    const d = evaluateOutputCommand({
      config: DEFAULT_BENCH_CONFIG,
      pin,
      desiredOn: true,
      live: LIVE_OK,
      armed: true,
    });
    expect(d.blocking.map((b) => b.code)).toContain("PHYSICAL_ACTUATION_DISABLED");
  });

  it("controlador serial recusa energizar antes de tocar na porta", async () => {
    vi.stubEnv("VITE_ENABLE_PHYSICAL_ACTUATION", "");
    const ctl = new BenchController(() => null);
    await expect(ctl.setOutput(4, true)).resolves.toEqual({
      ok: false,
      error: PHYSICAL_ACTUATION_DISABLED_MESSAGE,
    });
    // Desligar não é barrado pela flag (aqui falha só por não haver porta).
    await expect(ctl.setOutput(4, false)).resolves.toEqual({
      ok: false,
      error: "Arduino desconectado.",
    });
  });
});

describe("escrita em campo do Runtime (gateway)", () => {
  it("é desligada por padrão e só o literal '1' habilita", () => {
    expect(isRuntimeFieldWriteAllowed({})).toBe(false);
    for (const v of ["true", "yes", "01", " 1", ""]) {
      expect(isRuntimeFieldWriteAllowed({ ELETRICAI_RUNTIME_ALLOW_FIELD_WRITE: v })).toBe(false);
    }
    expect(isRuntimeFieldWriteAllowed({ ELETRICAI_RUNTIME_ALLOW_FIELD_WRITE: "1" })).toBe(true);
  });

  it("daemon sem programa recusa o arme pelo motivo de sempre", () => {
    const daemon = new RuntimeDaemon(undefined, undefined, () => false);
    expect(daemon.arm()).toEqual({ ok: false, blockers: ["nenhum programa carregado"] });
  });

  it("mensagem de bloqueio cita a variável que o responsável local precisa definir", () => {
    expect(RUNTIME_FIELD_WRITE_DISABLED_MESSAGE).toContain("ELETRICAI_RUNTIME_ALLOW_FIELD_WRITE=1");
  });
});
