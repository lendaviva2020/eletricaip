// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type React from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  isModeInScope,
  isNavKeyInScope,
  isRouteInScope,
  modeForScope,
  resolveProductScope,
  scopeFromEnv,
  useProductScopeStore,
} from "@/lib/product-scope";
import { MODES } from "@/lib/workspace-data";
import { ModeTabs } from "@/components/mode-tabs";
import { useEditorStore } from "@/lib/editor/store";

describe("escopo do produto (D6 / P1-2)", () => {
  it("admin da plataforma ou build com VITE_PRODUCT_SCOPE=full vê tudo; o resto vê o NR-10", () => {
    expect(resolveProductScope({ isPlatformAdmin: true, envScope: null })).toBe("full");
    expect(resolveProductScope({ isPlatformAdmin: false, envScope: "full" })).toBe("full");
    expect(resolveProductScope({ isPlatformAdmin: false, envScope: null })).toBe("nr10");
  });

  it("só o literal 'full' abre o escopo pelo build", () => {
    expect(scopeFromEnv("full")).toBe("full");
    expect(scopeFromEnv(" FULL ")).toBe("full");
    for (const v of [undefined, "", "true", "1", "nr10", "fulll", 1]) {
      expect(scopeFromEnv(v)).toBeNull();
    }
  });

  it("NR-10 mostra só Unifilar e Multifilar entre os editores", () => {
    const visible = MODES.map((m) => m.id).filter((id) => isModeInScope(id, "nr10"));
    expect(visible.sort()).toEqual(["multifilar", "unifilar"]);
    for (const id of MODES.map((m) => m.id)) expect(isModeInScope(id, "full")).toBe(true);
  });

  it("editor congelado cai no unifilar; editor vendido é mantido", () => {
    expect(modeForScope("ladder", "nr10")).toBe("unifilar");
    expect(modeForScope("scada", "nr10")).toBe("unifilar");
    expect(modeForScope("multifilar", "nr10")).toBe("multifilar");
    expect(modeForScope("ladder", "full")).toBe("ladder");
  });

  it("barra lateral e rotas congeladas saem da navegação; o essencial fica", () => {
    for (const key of ["ai", "analytics", "documents"])
      expect(isNavKeyInScope(key, "nr10")).toBe(false);
    for (const key of [
      "dashboard",
      "projects",
      "workspace",
      "calculations",
      "clients",
      "settings",
    ]) {
      expect(isNavKeyInScope(key, "nr10")).toBe(true);
    }
    for (const r of ["/realtime", "/settings/protocols", "/settings/edge-fleet"]) {
      expect(isRouteInScope(r, "nr10")).toBe(false);
      expect(isRouteInScope(r, "full")).toBe(true);
    }
    expect(isRouteInScope("/settings/billing", "nr10")).toBe(true);
  });

  it("congelar não apaga: as rotas continuam registradas no roteador", () => {
    const tree = readFileSync(resolve(__dirname, "../routeTree.gen.ts"), "utf8");
    for (const r of ["/ai", "/realtime", "/documents", "/settings/protocols"]) {
      expect(tree).toContain(`'${r}'`);
    }
  });
});

describe("ModeTabs no escopo NR-10", () => {
  const renderTabs = (ui: React.ReactElement) =>
    render(<QueryClientProvider client={new QueryClient()}>{ui}</QueryClientProvider>);

  beforeEach(() => {
    useProductScopeStore.getState().setScope("nr10");
    useEditorStore.setState({ activeMode: "unifilar" });
  });
  afterEach(() => {
    cleanup();
    useProductScopeStore.getState().setScope("full");
  });

  it("mostra só Unifilar e Multifilar e o menu não lista editores congelados", () => {
    renderTabs(<ModeTabs />);
    expect(screen.getByRole("tab", { name: /unifilar|single-line/i })).toBeTruthy();
    expect(screen.queryByRole("tab", { name: /ladder/i })).toBeNull();
    fireEvent.click(screen.getByTestId("environments-menu-btn"));
    const popover = screen.getByTestId("environments-menu-popover");
    expect(popover.textContent).toContain("Elétrica");
    expect(popover.textContent).not.toContain("Controle & CLP");
    expect(popover.textContent).not.toContain("Supervisão & Operação");
    expect(screen.queryByTestId("env-menu-item-scada")).toBeNull();
  });
});

describe("assistente de IA no escopo NR-10", () => {
  afterEach(() => useProductScopeStore.getState().setScope("full"));

  it("não abre editor congelado e avisa; abre editor do plano", async () => {
    const { runEditorActions } = await import("@/lib/ai/editor-assistant-client");
    useProductScopeStore.getState().setScope("nr10");
    useEditorStore.setState({ activeMode: "unifilar" });
    const blocked = runEditorActions("unifilar", [{ type: "open_editor", mode: "ladder" }]);
    expect(useEditorStore.getState().activeMode).toBe("unifilar");
    expect(blocked.notes.join(" ")).toMatch(/não faz parte do seu plano/);
    runEditorActions("unifilar", [{ type: "open_editor", mode: "multifilar" }]);
    expect(useEditorStore.getState().activeMode).toBe("multifilar");
  });
});
