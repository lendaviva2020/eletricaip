// Bloqueio de acionamento físico (regra 21 do AGENTS.md; NR-10/NR-12).
//
// O produto web NÃO energiza saídas reais por padrão. Ligar uma saída da
// bancada Arduino (Web Serial) ou armar a escrita em campo do ElétricAi Runtime
// exige habilitação EXPLÍCITA:
//   - navegador: VITE_ENABLE_PHYSICAL_ACTUATION=true no build;
//   - gateway do Runtime: ELETRICAI_RUNTIME_ALLOW_FIELD_WRITE=1 no ambiente do
//     processo, definido por quem instala o gateway no local.
// Desligar/parar é SEMPRE permitido — a flag só restringe energizar.
// Qualquer valor diferente do literal esperado é tratado como desligado
// (fail-closed: "1", "yes", "TRUE " não habilitam o navegador).

export const PHYSICAL_ACTUATION_DISABLED_MESSAGE =
  "Acionamento físico desabilitado neste ambiente: o produto web só lê e simula. " +
  "A habilitação exige build dedicado e projeto de autorização (AGENTS.md, regra 21).";

export const RUNTIME_FIELD_WRITE_DISABLED_MESSAGE =
  "escrita em campo desabilitada neste gateway (defina ELETRICAI_RUNTIME_ALLOW_FIELD_WRITE=1 " +
  "no ambiente do processo, por decisão local do responsável técnico)";

type EnvRecord = Readonly<Record<string, unknown>>;

/** Navegador: lê a flag do build. Só o literal "true" habilita. */
export function isPhysicalActuationEnabled(env: EnvRecord | undefined = readBuildEnv()): boolean {
  return env?.VITE_ENABLE_PHYSICAL_ACTUATION === "true";
}

/** Gateway (Node/Bun): lê a variável do processo. Só o literal "1" habilita. */
export function isRuntimeFieldWriteAllowed(env: EnvRecord | undefined = readProcessEnv()): boolean {
  return env?.ELETRICAI_RUNTIME_ALLOW_FIELD_WRITE === "1";
}

function readBuildEnv(): EnvRecord | undefined {
  const meta = import.meta as unknown as { env?: EnvRecord };
  return meta.env;
}

function readProcessEnv(): EnvRecord | undefined {
  return typeof process !== "undefined" ? process.env : undefined;
}
