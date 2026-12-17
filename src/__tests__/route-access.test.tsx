// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type React from "react";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from "@tanstack/react-router";
import { allowsGuest, isOpenPath, isPublicPath } from "@/lib/route-access";
import { GuestShell } from "@/components/guest-shell";
import { useI18nStore } from "@/lib/i18n";

describe("classificação de rotas do portão de autenticação", () => {
  it("rotas públicas continuam públicas", () => {
    for (const p of [
      "/",
      "/login",
      "/signup",
      "/termos",
      "/privacidade",
      "/auth/callback",
      "/invite/abc",
    ]) {
      expect(isPublicPath(p)).toBe(true);
    }
  });

  it("/calculations é aberta (visitante usa) mas não é pública (logado mantém o app)", () => {
    expect(isOpenPath("/calculations")).toBe(true);
    expect(isOpenPath("/calculations/")).toBe(true);
    expect(isPublicPath("/calculations")).toBe(false);
    expect(allowsGuest("/calculations")).toBe(true);
  });

  it("rotas privadas exigem sessão", () => {
    for (const p of [
      "/dashboard",
      "/workspace",
      "/projects",
      "/settings/billing",
      "/calculations-extra",
      "/calculationsx",
      "/documents",
    ]) {
      expect(allowsGuest(p)).toBe(false);
    }
  });

  it("prefixo público não vaza para caminhos parecidos", () => {
    expect(isPublicPath("/invitex")).toBe(false);
    expect(isPublicPath("/auth")).toBe(false);
  });
});

describe("tela aberta sem servidor", () => {
  it("a calculadora não importa server functions nem o cliente Supabase", () => {
    const src = readFileSync(resolve(__dirname, "../routes/calculations.tsx"), "utf8");
    const imports = [...src.matchAll(/from\s+"([^"]+)"/g)].map((m) => m[1]);
    for (const spec of imports) {
      expect(spec).not.toMatch(/functions|supabase|\.server|use-auth/);
    }
  });
});

describe("GuestShell", () => {
  afterEach(() => cleanup());

  async function renderShell(child: React.ReactNode) {
    const rootRoute = createRootRoute();
    const index = createRoute({
      getParentRoute: () => rootRoute,
      path: "/",
      component: () => <GuestShell>{child}</GuestShell>,
    });
    const router = createRouter({
      routeTree: rootRoute.addChildren([index]),
      history: createMemoryHistory({ initialEntries: ["/"] }),
    });
    await router.load();
    render(<RouterProvider router={router} />);
  }

  it("mostra o conteúdo, entrar, criar conta e a chamada para o produto", async () => {
    useI18nStore.setState({ locale: "pt-BR" });
    await renderShell(<p>conteúdo da calculadora</p>);
    expect(await screen.findByText("conteúdo da calculadora")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Entrar" }).getAttribute("href")).toBe(
      "/login?redirect=%2Fcalculations",
    );
    expect(screen.getByRole("link", { name: "Criar conta grátis" }).getAttribute("href")).toBe(
      "/signup",
    );
    expect(screen.getByText("Do cálculo ao prontuário NR-10")).toBeTruthy();
  });
});
