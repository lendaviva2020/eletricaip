// Supabase env (TanStack Start + Vite). Client uses VITE_* via import.meta.env;
// server fallbacks read process.env (VITE_* or unprefixed names injected at runtime).
// No navegador o Vite expõe VITE_* e NEXT_PUBLIC_SUPABASE_* (envPrefix em
// vite.config.ts — os nomes que a integração Vercel ↔ Supabase cria).
// Não há chave embutida no código (RISK-008): sem chave no ambiente, o cliente
// falha com mensagem clara em vez de usar silenciosamente outro projeto.
//
// Validação explícita: a URL e a chave ativas precisam pertencer ao projeto
// Supabase esperado. Uma configuração de outro projeto (ex.: variável antiga
// herdada de integração) gera erro claro em vez de ser usada silenciosamente.

const CONFIGURED_PROJECT_REF =
  (typeof process !== "undefined" &&
    process.env &&
    (
      process.env["SUPABASE_PROJECT_REF"] ||
      process.env["ELETRICAI_SUPABASE_PROJECT_REF"] ||
      process.env["VITE_SUPABASE_PROJECT_REF"]
    )?.trim()) ||
  (typeof import.meta !== "undefined" &&
    (
      import.meta as unknown as { env?: Record<string, string | undefined> }
    ).env?.VITE_SUPABASE_PROJECT_REF?.trim()) ||
  "";

export const EXPECTED_SUPABASE_PROJECT_REF = CONFIGURED_PROJECT_REF || "uphycxrpbzqhlhlcmlof";

const SUPABASE_URL_FALLBACK = `https://${EXPECTED_SUPABASE_PROJECT_REF}.supabase.co`;

export interface SupabasePublicEnv {
  url: string;
  anonKey: string;
}

/** Extrai o project ref de `https://<ref>.supabase.co`. Retorna null para outros hosts. */
export function projectRefFromUrl(url: string): string | null {
  try {
    const host = new URL(url).hostname;
    const m = /^([a-z0-9]{20})\.supabase\.(co|in)$/i.exec(host);
    return m ? m[1].toLowerCase() : null;
  } catch {
    return null;
  }
}

function decodeBase64Url(segment: string): string | null {
  try {
    const b64 = segment.replace(/-/g, "+").replace(/_/g, "/");
    const padded = b64 + "=".repeat((4 - (b64.length % 4)) % 4);
    if (typeof atob === "function") return atob(padded);
    if (typeof Buffer !== "undefined") return Buffer.from(padded, "base64").toString("utf8");
    return null;
  } catch {
    return null;
  }
}

/**
 * Para chaves legadas (JWT anon), lê o claim `ref`. Chaves `sb_publishable_*`
 * não carregam o ref — retorna null (não verificável localmente).
 */
export function projectRefFromKey(key: string): string | null {
  const parts = key.split(".");
  if (parts.length !== 3) return null;
  const json = decodeBase64Url(parts[1]);
  if (!json) return null;
  try {
    const payload: unknown = JSON.parse(json);
    if (payload && typeof payload === "object" && "ref" in payload) {
      const ref = (payload as { ref: unknown }).ref;
      return typeof ref === "string" ? ref : null;
    }
    return null;
  } catch {
    return null;
  }
}

export class SupabaseConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SupabaseConfigError";
  }
}

/** Identifica URL loopback local autorizada apenas em ambiente local/teste controlado. */
export function isAuthorizedLocalSupabaseUrl(url: string): boolean {
  const proc = typeof process !== "undefined" ? process.env : undefined;
  const allowLocal =
    proc?.["ALLOW_LOCAL_SUPABASE"] === "true" ||
    proc?.["NODE_ENV"] === "test" ||
    Boolean(proc?.["VITEST"]);
  if (!allowLocal) return false;
  try {
    const parsed = new URL(url);
    return (
      (parsed.protocol === "http:" || parsed.protocol === "https:") &&
      (parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost")
    );
  } catch {
    return false;
  }
}

/**
 * Valida que URL e chave pertencem ao projeto esperado. Lança
 * SupabaseConfigError com diagnóstico seguro (sem expor a chave).
 */
export function assertSupabaseProject(
  env: SupabasePublicEnv,
  expectedRef: string = EXPECTED_SUPABASE_PROJECT_REF,
): void {
  if (isAuthorizedLocalSupabaseUrl(env.url)) {
    return;
  }
  const urlRef = projectRefFromUrl(env.url);
  if (urlRef !== expectedRef) {
    throw new SupabaseConfigError(
      `[Supabase] Configuração inválida: a URL ativa aponta para o projeto "${urlRef ?? "desconhecido"}", ` +
        `mas o projeto esperado é "${expectedRef}". Corrija VITE_SUPABASE_URL / SUPABASE_URL ` +
        `nas variáveis de ambiente do deploy e gere um novo build.`,
    );
  }
  const keyRef = projectRefFromKey(env.anonKey);
  if (keyRef !== null && keyRef !== expectedRef) {
    throw new SupabaseConfigError(
      `[Supabase] Configuração inválida: a chave pública pertence ao projeto "${keyRef}", ` +
        `mas o projeto esperado é "${expectedRef}". Corrija VITE_SUPABASE_PUBLISHABLE_KEY ` +
        `nas variáveis de ambiente do deploy e gere um novo build.`,
    );
  }
}

function readRawEnv(): SupabasePublicEnv {
  const isClient = typeof window !== "undefined";

  const fromProc = (k: string) =>
    typeof process !== "undefined" && process.env ? (process.env[k] ?? "") : "";

  // Nomes com ELETRICAI_ são os da integração Vercel ↔ Supabase quando o banco
  // foi conectado com o prefixo "ELETRICAI" (escolha feita no painel da Vercel).
  const url = isClient
    ? (import.meta.env.VITE_SUPABASE_URL ??
      import.meta.env.NEXT_PUBLIC_SUPABASE_URL ??
      import.meta.env.NEXT_PUBLIC_ELETRICAI_SUPABASE_URL ??
      "")
    : fromProc("VITE_SUPABASE_URL") ||
      fromProc("SUPABASE_URL") ||
      fromProc("NEXT_PUBLIC_SUPABASE_URL") ||
      fromProc("ELETRICAI_SUPABASE_URL") ||
      fromProc("NEXT_PUBLIC_ELETRICAI_SUPABASE_URL");

  const anonKey = isClient
    ? (import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ??
      import.meta.env.VITE_SUPABASE_ANON_KEY ??
      import.meta.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ??
      import.meta.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ??
      import.meta.env.NEXT_PUBLIC_ELETRICAI_SUPABASE_PUBLISHABLE_KEY ??
      import.meta.env.NEXT_PUBLIC_ELETRICAI_SUPABASE_ANON_KEY ??
      "")
    : fromProc("VITE_SUPABASE_PUBLISHABLE_KEY") ||
      fromProc("VITE_SUPABASE_ANON_KEY") ||
      fromProc("SUPABASE_PUBLISHABLE_KEY") ||
      fromProc("SUPABASE_ANON_KEY") ||
      fromProc("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY") ||
      fromProc("NEXT_PUBLIC_SUPABASE_ANON_KEY") ||
      fromProc("ELETRICAI_SUPABASE_PUBLISHABLE_KEY") ||
      fromProc("ELETRICAI_SUPABASE_ANON_KEY") ||
      fromProc("NEXT_PUBLIC_ELETRICAI_SUPABASE_PUBLISHABLE_KEY") ||
      fromProc("NEXT_PUBLIC_ELETRICAI_SUPABASE_ANON_KEY");

  return { url, anonKey };
}

/**
 * Resolve URL + chave do projeto:
 * - Sem URL no ambiente, usa a URL do projeto esperado (pública por desenho).
 * - A chave SEMPRE vem do ambiente; não existe chave embutida.
 * O resultado é validado contra EXPECTED_SUPABASE_PROJECT_REF.
 */
export function resolveSupabasePublicEnv(raw: SupabasePublicEnv): SupabasePublicEnv {
  const url = raw.url.trim() || SUPABASE_URL_FALLBACK;
  const anonKey = raw.anonKey.trim();
  const resolved: SupabasePublicEnv = { url, anonKey };
  if (resolved.anonKey) assertSupabaseProject(resolved);
  return resolved;
}

export function getSupabasePublicEnv(): SupabasePublicEnv {
  return resolveSupabasePublicEnv(readRawEnv());
}

export function getMissingSupabasePublicEnv(
  env: SupabasePublicEnv = getSupabasePublicEnv(),
): string[] {
  const missing: string[] = [];
  if (!env.url) missing.push("VITE_SUPABASE_URL");
  if (!env.anonKey) missing.push("VITE_SUPABASE_PUBLISHABLE_KEY (ou NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY)");
  return missing;
}
