/**
 * CAPTCHA dos fluxos de autenticação (D-3 da auditoria de 2026-12-17).
 *
 * O Supabase Auth valida o token no servidor dele quando a proteção por
 * CAPTCHA está ligada no painel (Authentication → Bot and Abuse Protection,
 * provedor Cloudflare Turnstile, com a chave SECRETA só lá). O app só precisa
 * da chave PÚBLICA do site (`VITE_TURNSTILE_SITE_KEY`) para desenhar o widget
 * e mandar `captchaToken` em login, cadastro e recuperação de senha.
 *
 * Sem chave pública o widget não aparece e nenhum token é enviado — o que só é
 * correto se o CAPTCHA também estiver DESLIGADO no painel (senão o login falha
 * com "captcha verification process failed"). Por isso as duas configurações
 * precisam mudar juntas.
 */

/** Origem do script e do iframe do Turnstile (precisa estar na CSP). */
export const TURNSTILE_ORIGIN = "https://challenges.cloudflare.com";
export const TURNSTILE_SCRIPT_URL = `${TURNSTILE_ORIGIN}/turnstile/v0/api.js?render=explicit`;

// Chaves de site do Turnstile: prefixo "0x" + alfanuméricos/_/-. O formato é
// conferido para que um valor colado errado (com aspas, espaço ou a chave
// secreta de outro serviço) não chegue ao widget.
const SITE_KEY_PATTERN = /^0x[A-Za-z0-9_-]{8,64}$/;

/** Limite do token devolvido pelo widget (o Turnstile emite ≈ 2 KB). */
export const MAX_CAPTCHA_TOKEN_LENGTH = 4096;

type EnvLike = Readonly<Record<string, string | boolean | undefined>>;

/**
 * Chave pública do site, ou `null` quando o CAPTCHA não está configurado ou a
 * chave é inválida (um aviso é registrado no console para o desenvolvedor).
 */
export function captchaSiteKey(env: EnvLike = import.meta.env): string | null {
  const raw = env.VITE_TURNSTILE_SITE_KEY;
  if (typeof raw !== "string") return null;
  const key = raw.trim().replace(/^["']|["']$/g, "");
  if (key.length === 0) return null;
  if (!SITE_KEY_PATTERN.test(key)) {
    console.warn("[captcha] VITE_TURNSTILE_SITE_KEY com formato inválido; CAPTCHA desativado.");
    return null;
  }
  return key;
}

/** Token aceitável para enviar ao Supabase Auth (string curta, sem controle). */
export function isUsableCaptchaToken(token: unknown): token is string {
  return (
    typeof token === "string" &&
    token.length > 0 &&
    token.length <= MAX_CAPTCHA_TOKEN_LENGTH &&
    // eslint-disable-next-line no-control-regex
    !/[\u0000-\u001f\u007f\s]/.test(token)
  );
}

export type CaptchaGate =
  | { required: false }
  | { required: true; token: string }
  | { required: true; token: null; message: string };

/**
 * Decide se o envio pode seguir. Com CAPTCHA ligado, exige token válido;
 * desligado, segue sem token.
 */
export function captchaGate(siteKey: string | null, token: string | null): CaptchaGate {
  if (!siteKey) return { required: false };
  if (isUsableCaptchaToken(token)) return { required: true, token };
  return {
    required: true,
    token: null,
    message: "Confirme a verificação de segurança antes de continuar.",
  };
}
