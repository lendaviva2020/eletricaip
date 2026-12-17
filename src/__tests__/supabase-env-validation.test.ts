import { describe, expect, it } from "vitest";
import {
  EXPECTED_SUPABASE_PROJECT_REF,
  SupabaseConfigError,
  assertSupabaseProject,
  projectRefFromKey,
  projectRefFromUrl,
  resolveSupabasePublicEnv,
} from "@/integrations/supabase/env";

function fakeJwt(ref: string): string {
  const enc = (o: object) =>
    Buffer.from(JSON.stringify(o))
      .toString("base64")
      .replace(/=+$/, "")
      .replace(/\+/g, "-")
      .replace(/\//g, "_");
  return `${enc({ alg: "HS256", typ: "JWT" })}.${enc({ iss: "supabase", ref, role: "anon" })}.sig`;
}

const OLD_REF = "hcjkwqyxqxnbqikwltvc";
const GOOD_URL = `https://${EXPECTED_SUPABASE_PROJECT_REF}.supabase.co`;
const OLD_URL = `https://${OLD_REF}.supabase.co`;

describe("Supabase env — validação do projeto ativo", () => {
  it("extrai ref da URL e da chave JWT", () => {
    expect(projectRefFromUrl(GOOD_URL)).toBe(EXPECTED_SUPABASE_PROJECT_REF);
    expect(projectRefFromUrl("https://example.com")).toBeNull();
    expect(projectRefFromKey(fakeJwt(OLD_REF))).toBe(OLD_REF);
    expect(projectRefFromKey("sb_publishable_abc")).toBeNull();
  });

  it("sem env usa a URL do projeto esperado e NÃO inventa chave (RISK-008)", () => {
    const env = resolveSupabasePublicEnv({ url: "", anonKey: "" });
    expect(projectRefFromUrl(env.url)).toBe(EXPECTED_SUPABASE_PROJECT_REF);
    expect(env.anonKey).toBe("");
  });

  it("o projeto esperado padrão é o banco atual (uphycxrpbzqhlhlcmlof)", () => {
    expect(EXPECTED_SUPABASE_PROJECT_REF).toBe("uphycxrpbzqhlhlcmlof");
  });

  it("rejeita a URL do projeto antigo desligado", () => {
    expect(() =>
      resolveSupabasePublicEnv({
        url: "https://rvaaxvdimggztjxoktvy.supabase.co",
        anonKey: "sb_publishable_x",
      }),
    ).toThrow(SupabaseConfigError);
  });

  it("rejeita URL de outro projeto (ex.: variável antiga na Vercel)", () => {
    expect(() => resolveSupabasePublicEnv({ url: OLD_URL, anonKey: "sb_publishable_x" })).toThrow(
      SupabaseConfigError,
    );
  });

  it("nunca combina URL do ambiente com a chave de fallback de outro projeto", () => {
    // URL antiga sem chave: não pode receber a chave de fallback silenciosamente.
    const env = resolveSupabasePublicEnv({ url: OLD_URL, anonKey: "" });
    expect(env.anonKey).toBe("");
  });

  it("rejeita chave JWT de outro projeto mesmo com URL correta", () => {
    expect(() => assertSupabaseProject({ url: GOOD_URL, anonKey: fakeJwt(OLD_REF) })).toThrow(
      /chave pública pertence ao projeto/,
    );
  });

  it("aceita URL correta com chave publishable ou JWT do mesmo projeto", () => {
    expect(() =>
      assertSupabaseProject({ url: GOOD_URL, anonKey: "sb_publishable_x" }),
    ).not.toThrow();
    expect(() =>
      assertSupabaseProject({ url: GOOD_URL, anonKey: fakeJwt(EXPECTED_SUPABASE_PROJECT_REF) }),
    ).not.toThrow();
  });

  it("diagnóstico não expõe a chave", () => {
    const key = fakeJwt(OLD_REF);
    try {
      assertSupabaseProject({ url: GOOD_URL, anonKey: key });
    } catch (e) {
      expect((e as Error).message).not.toContain(key);
    }
  });
});

describe("Supabase env — integração Vercel com prefixo ELETRICAI", () => {
  it("lê URL e chave publicável dos nomes NEXT_PUBLIC_ELETRICAI_SUPABASE_*", async () => {
    const { vi } = await import("vitest");
    const { getSupabasePublicEnv } = await import("@/integrations/supabase/env");
    const names = [
      "VITE_SUPABASE_URL",
      "NEXT_PUBLIC_SUPABASE_URL",
      "SUPABASE_URL",
      "VITE_SUPABASE_PUBLISHABLE_KEY",
      "VITE_SUPABASE_ANON_KEY",
      "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY",
      "NEXT_PUBLIC_SUPABASE_ANON_KEY",
      "SUPABASE_PUBLISHABLE_KEY",
      "SUPABASE_ANON_KEY",
    ];
    try {
      for (const n of names) vi.stubEnv(n, undefined);
      vi.stubEnv("NEXT_PUBLIC_ELETRICAI_SUPABASE_URL", GOOD_URL);
      vi.stubEnv("ELETRICAI_SUPABASE_URL", GOOD_URL);
      vi.stubEnv("NEXT_PUBLIC_ELETRICAI_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_teste");
      vi.stubEnv("ELETRICAI_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_teste");
      const env = getSupabasePublicEnv();
      expect(env.url).toBe(GOOD_URL);
      expect(env.anonKey).toBe("sb_publishable_teste");
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
