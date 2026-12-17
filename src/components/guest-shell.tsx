import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { useI18n } from "@/lib/i18n";

/**
 * Moldura para visitantes em telas abertas (ver `lib/route-access.ts`).
 * Não carrega barra lateral, topbar nem nada que chame o servidor.
 */
export function GuestShell({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  return (
    <div
      className="flex min-h-screen flex-col bg-background text-foreground"
      data-testid="guest-shell"
    >
      <header className="flex h-12 shrink-0 items-center justify-between border-b border-border bg-card px-4">
        <Link to="/" className="text-sm font-semibold tracking-tight">
          ElétricAi
        </Link>
        <nav className="flex items-center gap-2 text-xs">
          <Link
            to="/login"
            search={{ redirect: "/calculations" }}
            className="rounded-md px-3 py-1.5 hover:bg-accent"
          >
            {t("guest.signIn")}
          </Link>
          <Link
            to="/signup"
            className="rounded-md bg-primary px-3 py-1.5 font-medium text-primary-foreground"
          >
            {t("guest.signUp")}
          </Link>
        </nav>
      </header>
      <main className="flex flex-1 flex-col">{children}</main>
      <aside
        className="border-t border-border bg-card px-4 py-5"
        aria-labelledby="guest-cta-title"
        data-testid="guest-cta"
      >
        <div className="mx-auto flex max-w-5xl flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 id="guest-cta-title" className="text-sm font-semibold">
              {t("guest.ctaTitle")}
            </h2>
            <p className="mt-1 max-w-2xl text-xs text-muted-foreground">{t("guest.ctaBody")}</p>
          </div>
          <Link
            to="/signup"
            className="inline-flex h-9 shrink-0 items-center justify-center rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground"
          >
            {t("guest.ctaButton")}
          </Link>
        </div>
      </aside>
    </div>
  );
}
