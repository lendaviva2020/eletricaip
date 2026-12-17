import { describe, expect, it, vi } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import {
  captchaGate,
  captchaSiteKey,
  isUsableCaptchaToken,
  MAX_CAPTCHA_TOKEN_LENGTH,
  TURNSTILE_ORIGIN,
} from "@/lib/security/captcha";

const VALID_KEY = "0x4AAAAAAAabcdefghijkl";

describe("captchaSiteKey", () => {
  it("sem variável: CAPTCHA desligado", () => {
    expect(captchaSiteKey({})).toBeNull();
    expect(captchaSiteKey({ VITE_TURNSTILE_SITE_KEY: "   " })).toBeNull();
  });

  it("aceita chave válida, com espaço ou aspas coladas por engano", () => {
    expect(captchaSiteKey({ VITE_TURNSTILE_SITE_KEY: VALID_KEY })).toBe(VALID_KEY);
    expect(captchaSiteKey({ VITE_TURNSTILE_SITE_KEY: ` "${VALID_KEY}"\n` })).toBe(VALID_KEY);
  });

  it("formato inválido desliga com aviso, sem chegar ao widget", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    expect(captchaSiteKey({ VITE_TURNSTILE_SITE_KEY: "sk_live_secret" })).toBeNull();
    expect(captchaSiteKey({ VITE_TURNSTILE_SITE_KEY: "0x<script>" })).toBeNull();
    expect(warn).toHaveBeenCalledTimes(2);
    warn.mockRestore();
  });
});

describe("captchaGate", () => {
  it("desligado: segue sem token", () => {
    expect(captchaGate(null, null)).toEqual({ required: false });
  });

  it("ligado sem token: bloqueia com mensagem", () => {
    const g = captchaGate(VALID_KEY, null);
    expect(g.required).toBe(true);
    expect(g.required && g.token).toBeNull();
  });

  it("ligado com token válido: devolve o token", () => {
    expect(captchaGate(VALID_KEY, "abc.DEF-123_x")).toEqual({
      required: true,
      token: "abc.DEF-123_x",
    });
  });

  it("token com espaço, controle ou grande demais é recusado", () => {
    expect(isUsableCaptchaToken("a b")).toBe(false);
    expect(isUsableCaptchaToken("a\u0000b")).toBe(false);
    expect(isUsableCaptchaToken("x".repeat(MAX_CAPTCHA_TOKEN_LENGTH + 1))).toBe(false);
    expect(isUsableCaptchaToken(42)).toBe(false);
  });
});

describe("integração nas telas e na CSP", () => {
  const root = path.resolve(__dirname, "../..");
  const read = (p: string) => fs.readFileSync(path.join(root, p), "utf8");

  it.each(["src/routes/login.tsx", "src/routes/signup.tsx", "src/routes/forgot-password.tsx"])(
    "%s envia captchaToken e mostra o widget",
    (file) => {
      const src = read(file);
      expect(src).toContain("useAuthCaptcha()");
      expect(src).toContain("captchaToken");
      expect(src).toContain("{captcha.widget}");
      expect(src).toContain("captcha.reset()");
    },
  );

  it("CSP de produção libera script e iframe do Turnstile, e só isso", () => {
    const vercel = JSON.parse(read("vercel.json")) as {
      headers: Array<{ headers: Array<{ key: string; value: string }> }>;
    };
    const csp = vercel.headers
      .flatMap((h) => h.headers)
      .find((h) => h.key === "Content-Security-Policy")?.value;
    expect(csp).toBeDefined();
    const directive = (name: string) =>
      csp!
        .split(";")
        .map((d) => d.trim())
        .find((d) => d.startsWith(`${name} `)) ?? "";
    expect(directive("script-src")).toContain(TURNSTILE_ORIGIN);
    expect(directive("frame-src")).toBe(`frame-src ${TURNSTILE_ORIGIN}`);
    expect(directive("frame-ancestors")).toBe("frame-ancestors 'none'");
  });
});
