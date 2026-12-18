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

  it("monta o SimCanvas sem loop de renderização e sem planta de exemplo", () => {
    expect(() => {
      renderWithQuery(<SimCanvas />);
    }).not.toThrow();

    expect(screen.queryByText(/8 motores/i)).toBeNull();
    expect(screen.getByText(/Pausar Plot/i)).toBeTruthy();
  });

  it("alimenta os gráficos do SimCanvas com amostras periódicas e permite pausar/iniciar plot", () => {
    renderWithQuery(<SimCanvas />);

    expect(screen.getByText("0 pts")).toBeTruthy();

    // Avança 450ms (3 ciclos de 150ms do osciloscópio)
    act(() => {
      vi.advanceTimersByTime(450);
    });
    expect(screen.getByText("3 pts")).toBeTruthy();

    // Pausa o plot
    const pausePlotBtn = screen.getByRole("button", { name: /Pausar Plot/i });
    act(() => {
      fireEvent.click(pausePlotBtn);
    });
    expect(screen.getByRole("button", { name: /Iniciar Plot/i })).toBeTruthy();

    act(() => {
      vi.advanceTimersByTime(450);
    });
    // Contagem de amostras não deve aumentar enquanto pausado
    expect(screen.getByText("3 pts")).toBeTruthy();

    // Retoma o plot
    const startPlotBtn = screen.getByRole("button", { name: /Iniciar Plot/i });
    act(() => {
      fireEvent.click(startPlotBtn);
    });
    act(() => {
      vi.advanceTimersByTime(300);
    });
    expect(screen.getByText("5 pts")).toBeTruthy();
  });

  it("não dispara alarme inventado (motor M-01, reator R-401) para tag qualquer", () => {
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
      vi.advanceTimersByTime(150);
    });

    const alarmsBtn = screen.getByRole("button", { name: /Alarmes/i });
    act(() => {
      fireEvent.click(alarmsBtn);
    });
    expect(screen.queryByText(/M-01/i)).toBeNull();
    expect(screen.queryByText(/R-401/i)).toBeNull();
  });
});
