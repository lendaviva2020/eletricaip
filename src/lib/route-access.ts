/**
 * Classificação de rotas para o portão de autenticação (`AuthGate`).
 *
 * - **Pública**: renderiza sem sessão e sem a barra lateral do app.
 * - **Aberta**: renderiza sem sessão (com cabeçalho público) e, para quem
 *   está logado, dentro do app normal. Só entram aqui telas que rodam 100 %
 *   no navegador e não chamam o servidor (ex.: `/calculations`).
 * - **Privada**: todo o resto exige sessão.
 *
 * Puro e testado: o portão de rotas não pode depender de efeitos colaterais.
 */

export const PUBLIC_PATHS: readonly string[] = [
  "/",
  "/login",
  "/signup",
  "/forgot-password",
  "/reset-password",
  "/privacidade",
  "/termos",
  "/para-empresas",
  "/para-autonomos",
  "/design-system",
];

const PUBLIC_PREFIXES: readonly string[] = ["/auth/callback", "/invite/"];

/** Telas sem servidor que visitantes podem usar (isca gratuita, D8/P1-4). */
export const OPEN_PATHS: readonly string[] = ["/calculations"];

/** Remove barra final (exceto na raiz) para comparar caminhos. */
function normalizePath(path: string): string {
  if (path.length > 1 && path.endsWith("/")) return path.replace(/\/+$/, "") || "/";
  return path;
}

export function isPublicPath(path: string): boolean {
  const p = normalizePath(path);
  return PUBLIC_PATHS.includes(p) || PUBLIC_PREFIXES.some((prefix) => p.startsWith(prefix));
}

export function isOpenPath(path: string): boolean {
  return OPEN_PATHS.includes(normalizePath(path));
}

/** Rotas que não exigem sessão (públicas ou abertas). */
export function allowsGuest(path: string): boolean {
  return isPublicPath(path) || isOpenPath(path);
}
