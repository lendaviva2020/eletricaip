// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { render, screen, fireEvent, act, cleanup } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { SimCanvas } from "@/components/canvases/sim-canvas";
import { useProjectStore } from "@/lib/project-store";
import { useEditorStore } from "@/lib/editor/store";
import { useNotificationStore } from "@/lib/notification-store";

// Mock ResponsiveContainer to avoid ResizeObserver / layout issues in jsdom
vi.mock("recharts", async () => {
  const actual = await vi.importActual<typeof import("recharts")>("recharts");
  return {
    ...actual,
    ResponsiveContainer: ({ children }: { children: React.ReactNode }) => (
      <div data-testid="recharts-responsive-container" style={{ width: 400, height: 200 }}>
        {children}
      </div>
    ),
  };
});

vi.mock("@tanstack/react-start", async () => {
  const actual =
    await vi.importActual<typeof import("@tanstack/react-start")>("@tanstack/react-start");
  return {
    ...actual,
    useServerFn: (fn: unknown) => fn,
  };
});

function renderWithQuery(ui: React.ReactElement) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
    },
  });
  return render(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>);
}

describe("SimCanvas — estabilidade contra React #185 e sem planta pronta", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    useProjectStore.setState({
      projectId: null,
      tags: {},
      runtime: { connected: true, source: "local" },
    });
    useEditorStore.setState({ editorTags: {} });
    useNotificationStore.setState({ notifications: [] });
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("monta o SimCanvas sem loop de renderização, sem planta de exemplo e com o aviso de simulação", () => {
    expect(() => {
      renderWithQuery(<SimCanvas />);
    }).not.toThrow();

    expect(screen.queryByText(/8 motores/i)).toBeNull();
    expect(screen.getByTestId("sim-banner").textContent).toMatch(/MODO SIMULAÇÃO/);
    expect(screen.getByTestId("sim-motors").textContent).toMatch(/Nenhum motor no unifilar/);
    // Sem motor e sem tag: gráfico mostra "sem sinal", nunca 0 plausível.
    expect(screen.getAllByText("sem sinal").length).toBeGreaterThan(0);
  });

  it("amostra periodicamente e permite congelar/retomar o gráfico", () => {
    renderWithQuery(<SimCanvas />);
    const count = () => {
      return Number(screen.getByTestId("sim-sample-count").textContent ?? "NaN");
    };
    expect(count()).toBe(0);
    act(() => {
      vi.advanceTimersByTime(750);
    });
    expect(count()).toBe(3);

    act(() => {
      fireEvent.click(screen.getByRole("button", { name: /Congelar gráfico/i }));
    });
    act(() => {
      vi.advanceTimersByTime(750);
    });
    expect(count()).toBe(3);

    act(() => {
      fireEvent.click(screen.getByRole("button", { name: /Retomar gráfico/i }));
    });
    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(count()).toBe(5);
  });

  it("não inventa alarme (motor M-01, reator R-401) para tag qualquer; tag vira opção do osciloscópio", () => {
    renderWithQuery(<SimCanvas />);
    act(() => {
      useEditorStore.getState().upsertTag({
        id: "t1",
        name: "TEMP_M01",
        type: "REAL",
        value: 98,
        forced: false,
      });
    });
    act(() => {
      vi.advanceTimersByTime(2100);
    });
    expect(screen.queryByText(/M-01/i)).toBeNull();
    expect(screen.queryByText(/R-401/i)).toBeNull();
    expect(screen.getByRole("button", { name: "TEMP_M01" })).toBeTruthy();
  });
});
