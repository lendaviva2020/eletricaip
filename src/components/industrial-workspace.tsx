import { useScadaProjectSync } from "@/hooks/use-scada-project-sync";
import { Suspense, lazy, useCallback, useEffect, useState } from "react";
import { ClientOnly, useRouter } from "@tanstack/react-router";
import { ModeTabs } from "@/components/mode-tabs";
import { UnifiedBottomDock } from "@/components/editor/unified-bottom-dock";
import { RightPanel } from "@/components/right-panel";
import {
  CircleNotch,
  CheckCircle,
  WarningCircle,
  CaretLeft,
  CaretRight,
  FolderOpen,
  PlusCircle,
  FileText,
  DownloadSimple,
  Robot,
  DotsThreeVertical,
} from "@phosphor-icons/react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { CanvasAiChat } from "@/components/canvas-ai-chat";
import { useProjectPersistence } from "@/lib/use-project-persistence";
import { useUnifilarLadderSync } from "@/hooks/use-unifilar-ladder-sync";
import { isBreakerComponent, type VoltaiComponentType } from "@/lib/palette/component-catalog";
import {
  LeftSidebarHost,
  hasRightPanel,
  showsLeftPanel,
} from "@/components/editor/left-sidebar-host";
import { useEditorStore } from "@/lib/editor/store";
import { shouldAutoCollapsePanels } from "@/lib/editor/tablet-layout";
import { ErrorBoundary } from "@/components/error-boundary";
import { EditorAiConfigBanner } from "@/components/editor-ai-config-banner";
import { EditorTutorial } from "@/components/editor-tutorial";
import { EngineeringDossierModal } from "@/components/dossier/engineering-dossier-modal";
import { UniversalImportModal } from "@/components/importer/universal-import-modal";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable";
import { useI18n } from "@/lib/i18n";

const UnifilarCanvas = lazy(() =>
  import("@/components/canvases/webgl-canvas").then((m) => ({ default: m.WebglCanvas })),
);
const LadderCanvas = lazy(() =>
  import("@/components/canvases/ladder-canvas").then((m) => ({ default: m.LadderCanvas })),
);
const ScadaLayout = lazy(() =>
  import("@/components/scada/scada-layout").then((m) => ({ default: m.ScadaLayout })),
);
const PlcCanvas = lazy(() =>
  import("@/components/canvases/plc-canvas").then((m) => ({ default: m.PlcCanvas })),
);
const SimCanvas = lazy(() =>
  import("@/components/canvases/sim-canvas").then((m) => ({ default: m.SimCanvas })),
);
const AlarmsCanvas = lazy(() =>
  import("@/components/canvases/alarms-canvas").then((m) => ({ default: m.AlarmsCanvas })),
);
const EngineeringStudio = lazy(() =>
  import("@/components/studio/engineering-studio").then((m) => ({ default: m.EngineeringStudio })),
);
const CompactStudioWorkspace = lazy(() =>
  import("@/components/compact-studio/compact-studio-workspace").then((m) => ({
    default: m.CompactStudioWorkspace,
  })),
);

export function IndustrialWorkspace({ projectId = null }: { projectId?: string | null }) {
  const router = useRouter();
  const mode = useEditorStore((s) => s.activeMode);
  const setMode = useEditorStore((s) => s.setActiveMode);
  const leftCollapsed = useEditorStore((s) => s.leftCollapsed);
  const rightCollapsed = useEditorStore((s) => s.rightCollapsed);
  const focusMode = useEditorStore((s) => s.focusMode);
  const toggleFocusMode = useEditorStore((s) => s.toggleFocusMode);
  const setFocusMode = useEditorStore((s) => s.setFocusMode);
  const toggleLeftPanel = useEditorStore((s) => s.toggleLeftPanel);
  const toggleRightPanel = useEditorStore((s) => s.toggleRightPanel);
  const setDragValidation = useEditorStore((s) => s.setDragValidation);
  const setValidateComponent = useEditorStore((s) => s.setValidateComponent);
  // Só abre painel/fundo escuro onde o modo tem painel: antes, no celular, a
  // alça do lado sem painel mostrava só o fundo preto sobre o canvas.
  const showLeft = showsLeftPanel(mode);
  const showRight = hasRightPanel(mode);

  const validateDraggedBreaker = useCallback(
    (componentType: VoltaiComponentType): boolean => {
      const isBreaker: boolean = isBreakerComponent(componentType);
      setDragValidation(
        isBreaker
          ? `${componentType} validado como disjuntor local.`
          : `${componentType} não é disjuntor; permitido como componente unifilar.`,
      );
      return isBreaker;
    },
    [setDragValidation],
  );

  useEffect(() => {
    setValidateComponent(validateDraggedBreaker);
    return () => setValidateComponent(null);
  }, [validateDraggedBreaker, setValidateComponent]);

  // Fase 8.1: em tablets (< 1280px, ex.: 1024x768) inicia com painéis recolhidos
  // para maximizar a área de desenho. Roda só na montagem; o usuário reabre pelas alças.
  const setPanelsCollapsed = useEditorStore((s) => s.setPanelsCollapsed);
  useEffect(() => {
    if (typeof window !== "undefined" && shouldAutoCollapsePanels(window.innerWidth)) {
      setPanelsCollapsed(true, true);
    }
  }, [setPanelsCollapsed]);

  // Painéis laterais: só UMA instância montada (gaveta < 1024 px ou coluna ≥ 1024 px).
  // Antes as duas ficavam montadas (uma escondida por CSS), duplicando ouvintes,
  // cálculos do painel de documentação e testes de seletor ambíguos.
  const lgUp = useMinWidth(1024);
  const showDrawer = lgUp !== true;
  const showColumns = lgUp !== false;
  const { loading, saveState, conflict, resolveConflict, blockedReason } =
    useProjectPersistence(projectId);
  // Ladder acompanha o unifilar depois que o projeto carregou (evita gerar
  // sobre o estado anterior e ser sobrescrito pelo carregamento).
  useUnifilarLadderSync(!loading);
  // Alarmes, auditoria e histórico persistentes + CCM como fonte de tags.
  useScadaProjectSync();
  const [dossierOpen, setDossierOpen] = useState(false);
  const [importerOpen, setImporterOpen] = useState(false);
  const [importerPayload, setImporterPayload] = useState<string>("");
  const [importerTab, setImporterTab] = useState<"input" | "preview" | "render" | "export">(
    "input",
  );

  // Interceptador e ouvinte global para pacotes colados no chat ou acionados na interface
  useEffect(() => {
    const handler = (e: any) => {
      const payload = e?.detail?.payload || "";
      const tab = e?.detail?.initialTab || (payload ? "input" : "export");
      setImporterPayload(payload);
      setImporterTab(tab);
      setImporterOpen(true);
    };
    window.addEventListener("eletricai-open-importer", handler);
    return () => window.removeEventListener("eletricai-open-importer", handler);
  }, []);

  // Atalho global Ctrl+Shift+F para Modo Foco de Engenharia e restauração ao sair do workspace
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "f") {
        e.preventDefault();
        toggleFocusMode();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      setFocusMode(false);
    };
  }, [toggleFocusMode, setFocusMode]);

  if (!projectId) {
    return <WorkspaceEmptyState />;
  }

  if (loading) {
    return <WorkspaceLoading />;
  }

  return (
    <div className="flex-1 flex min-h-0 min-w-0 h-full w-full relative overflow-hidden">
      {/* Backdrop para gavetas móveis/tablet (< 1024px) quando algum painel lateral estiver aberto */}
      {((showLeft && !leftCollapsed) || (showRight && !rightCollapsed)) && (
        <div
          onClick={() => setPanelsCollapsed(true, true)}
          className="lg:hidden absolute inset-0 z-30 bg-black/50"
          aria-hidden="true"
        />
      )}

      {/* Gaveta esquerda em mobile/tablet (< 1024px) */}
      {!leftCollapsed && showLeft && showDrawer && (
        <div
          data-tour="left-panel"
          className="lg:hidden flex absolute left-0 inset-y-0 z-40 max-w-[85vw] border-r border-border bg-panel h-full overflow-hidden"
        >
          <LeftSidebarHost mode={mode} />
          <button
            onClick={toggleLeftPanel}
            className="flex absolute -right-3 top-1/2 -translate-y-1/2 z-20 h-10 w-3 [@media(pointer:coarse)]:h-16 [@media(pointer:coarse)]:w-7 [@media(pointer:coarse)]:-right-7 bg-panel border border-border border-l-0 rounded-r-sm items-center justify-center hover:bg-accent text-muted-foreground hover:text-foreground cursor-pointer transition-colors touch-manipulation"
            title="Recolher painel esquerdo"
            aria-label="Recolher painel esquerdo"
          >
            <CaretLeft className="h-3 w-3" />
          </button>
        </div>
      )}

      {/* Alça para expandir o painel esquerdo quando recolhido */}
      {leftCollapsed && showLeft && (
        <button
          onClick={toggleLeftPanel}
          className="flex absolute left-0 top-1/2 -translate-y-1/2 z-30 h-12 w-4 [@media(pointer:coarse)]:h-16 [@media(pointer:coarse)]:w-6 bg-panel border border-border border-l-0 rounded-r-sm items-center justify-center hover:bg-accent text-muted-foreground hover:text-foreground cursor-pointer transition-colors touch-manipulation"
          title="Expandir biblioteca de componentes"
          data-tour="left-panel-handle"
          aria-label="Expandir painel esquerdo"
        >
          <CaretRight className="h-3.5 w-3.5" />
        </button>
      )}

      {/* Salvamento bloqueado: projeto não carregado ou snapshot ilegível. */}
      {blockedReason && !loading && (
        <div
          role="alert"
          className="absolute top-2 left-1/2 -translate-x-1/2 z-50 max-w-[min(42rem,92vw)] flex items-start gap-2 rounded-md border border-destructive bg-destructive/10 px-3 py-2 text-xs text-destructive shadow"
        >
          <WarningCircle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
          <span>{blockedReason}</span>
        </div>
      )}

      {/* Layout Redimensionável de 3 Colunas (Biblioteca | Canvas | Propriedades) */}
      <ResizablePanelGroup
        orientation="horizontal"
        className="flex-1 min-h-0 min-w-0 h-full w-full"
      >
        {!leftCollapsed && showLeft && showColumns && (
          <>
            <ResizablePanel
              id="workspace-left-panel"
              defaultSize={280}
              minSize={220}
              maxSize={420}
              groupResizeBehavior="preserve-pixel-size"
              className="hidden lg:flex relative h-full min-h-0 min-w-0 overflow-hidden"
            >
              <div
                data-tour="left-panel"
                className="flex relative w-full h-full min-h-0 min-w-0 overflow-hidden"
              >
                <LeftSidebarHost mode={mode} />
                <button
                  onClick={toggleLeftPanel}
                  className="flex absolute right-0 top-1/2 -translate-y-1/2 z-20 h-10 w-3 bg-panel border border-border border-r-0 rounded-l-sm items-center justify-center hover:bg-accent text-muted-foreground hover:text-foreground cursor-pointer transition-colors"
                  title="Recolher painel esquerdo"
                  aria-label="Recolher painel esquerdo"
                >
                  <CaretLeft className="h-3 w-3" />
                </button>
              </div>
            </ResizablePanel>
            <ResizableHandle withHandle className="hidden lg:flex" />
          </>
        )}

        {/* Área Central (Canvas + Controles) */}
        <ResizablePanel
          id="workspace-center-panel"
          minSize="30%"
          className="flex-1 flex flex-col min-w-0 min-h-0 h-full overflow-hidden"
        >
          <div className="flex-1 flex flex-col min-w-0 min-h-0 h-full overflow-hidden">
            <ModeTabs
              mobileActions={
                projectId ? (
                  <MobileWorkspaceActions
                    loading={loading}
                    state={saveState}
                    onOpenDossier={() => setDossierOpen(true)}
                    onOpenPrompt={() => {
                      setImporterPayload("");
                      setImporterTab("export");
                      setImporterOpen(true);
                    }}
                    onOpenImporter={() => {
                      setImporterPayload("");
                      setImporterTab("input");
                      setImporterOpen(true);
                    }}
                  />
                ) : null
              }
            />
            <ErrorBoundary fallback={null}>
              <EditorAiConfigBanner />
            </ErrorBoundary>
            <SaveBadge
              projectId={projectId}
              loading={loading}
              state={saveState}
              onOpenDossier={() => setDossierOpen(true)}
              onOpenPrompt={() => {
                setImporterPayload("");
                setImporterTab("export");
                setImporterOpen(true);
              }}
              onOpenImporter={() => {
                setImporterPayload("");
                setImporterTab("input");
                setImporterOpen(true);
              }}
            />
            <div
              data-tour="canvas"
              className="flex-1 min-h-0 min-w-0 relative bg-background overflow-hidden h-full w-full flex flex-col"
            >
              {/* ErrorBoundary keyed por `mode`: isola crashes (ex.: React #185)
                  ao canvas ativo e cria um boundary fresco ao trocar de aba. */}
              <ErrorBoundary key={mode}>
                {/* ClientOnly é obrigatório: sem ele o SSR resolve os React.lazy abaixo
                    e avalia Pixi/Konva no servidor (Worker), o que derruba a
                    renderização inteira da rota. */}
                <ClientOnly fallback={<CanvasFallback />}>
                  <Suspense fallback={<CanvasFallback />}>
                    {mode === "unifilar" && (
                      <UnifilarCanvas projectId={projectId} sheet="unifilar" />
                    )}
                    {mode === "multifilar" && (
                      <UnifilarCanvas projectId={projectId} sheet="multifilar" />
                    )}
                    {mode === "ladder" && <LadderCanvas />}
                    {mode === "scada" && <ScadaLayout projectId={projectId} />}
                    {mode === "plc" && <PlcCanvas />}
                    {mode === "sim" && <SimCanvas />}
                    {mode === "alarms" && <AlarmsCanvas />}
                    {mode === "studio" && <EngineeringStudio projectId={projectId} />}
                    {mode === "compactStudio" && (
                      <CompactStudioWorkspace projectId={projectId ?? undefined} />
                    )}
                  </Suspense>
                </ClientOnly>
              </ErrorBoundary>

              <ErrorBoundary fallback={null}>
                <CanvasAiChat />
              </ErrorBoundary>
            </div>
            {showRight && (
              <ErrorBoundary fallback={null}>
                <UnifiedBottomDock />
              </ErrorBoundary>
            )}
          </div>
        </ResizablePanel>

        {!rightCollapsed && showRight && showColumns && (
          <>
            <ResizableHandle withHandle className="hidden lg:flex" />
            <ResizablePanel
              id="workspace-right-panel"
              defaultSize={320}
              minSize={260}
              maxSize={480}
              groupResizeBehavior="preserve-pixel-size"
              className="hidden lg:flex relative h-full min-h-0 min-w-0 overflow-hidden"
            >
              <div
                data-tour="right-panel"
                className="flex relative w-full h-full min-h-0 min-w-0 overflow-hidden"
              >
                <button
                  onClick={toggleRightPanel}
                  className="flex absolute left-0 top-1/2 -translate-y-1/2 z-20 h-10 w-3 bg-panel border border-border border-l-0 rounded-r-sm items-center justify-center hover:bg-accent text-muted-foreground hover:text-foreground cursor-pointer transition-colors"
                  title="Recolher painel direito"
                  aria-label="Recolher painel direito"
                >
                  <CaretRight className="h-3 w-3" />
                </button>
                <RightPanel />
              </div>
            </ResizablePanel>
          </>
        )}
      </ResizablePanelGroup>

      {/* Gaveta direita em mobile/tablet (< 1024px) */}
      {!rightCollapsed && showRight && showDrawer && (
        <div
          data-tour="right-panel"
          className="lg:hidden flex absolute right-0 inset-y-0 z-40 max-w-[85vw] border-l border-border bg-panel h-full overflow-hidden"
        >
          <button
            onClick={toggleRightPanel}
            className="flex absolute -left-3 top-1/2 -translate-y-1/2 z-20 h-10 w-3 [@media(pointer:coarse)]:h-16 [@media(pointer:coarse)]:w-7 [@media(pointer:coarse)]:-left-7 bg-panel border border-border border-r-0 rounded-l-sm items-center justify-center hover:bg-accent text-muted-foreground hover:text-foreground cursor-pointer transition-colors touch-manipulation"
            title="Recolher painel direito"
            aria-label="Recolher painel direito"
          >
            <CaretRight className="h-3 w-3" />
          </button>
          <RightPanel />
        </div>
      )}

      {/* Alça para expandir o painel direito quando recolhido */}
      {rightCollapsed && showRight && (
        <button
          onClick={toggleRightPanel}
          className="flex absolute right-0 top-1/2 -translate-y-1/2 z-30 h-12 w-4 [@media(pointer:coarse)]:h-16 [@media(pointer:coarse)]:w-6 bg-panel border border-border border-r-0 rounded-l-sm items-center justify-center hover:bg-accent text-muted-foreground hover:text-foreground cursor-pointer transition-colors touch-manipulation"
          title="Expandir painel de propriedades e IA"
          data-tour="right-panel-handle"
          aria-label="Expandir painel direito"
        >
          <CaretLeft className="h-3.5 w-3.5" />
        </button>
      )}

      <EditorTutorial />

      {/* Modal de Conflito de Versão Concorrente */}
      <Dialog
        open={!!conflict}
        onOpenChange={(open) => {
          if (!open && conflict) resolveConflict("reload");
        }}
      >
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-destructive">
              <WarningCircle className="h-5 w-5" />
              Conflito de Versão Detectado
            </DialogTitle>
            <DialogDescription className="pt-2 text-sm text-foreground/80 space-y-2">
              <span className="block">
                Este projeto foi modificado no servidor por outra sessão ou usuário.
              </span>
              <span className="block text-xs text-muted-foreground bg-muted p-2.5 rounded font-mono break-all">
                {conflict?.message}
              </span>
              <span className="block text-xs">
                Para evitar inconsistências ou perda de alterações, escolha como prosseguir:
              </span>
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2 sm:gap-2 mt-2">
            <button
              onClick={() => resolveConflict("reload")}
              className="px-4 py-2 text-sm font-medium rounded-md border border-border bg-background hover:bg-accent text-foreground transition-colors"
            >
              Recarregar do servidor
            </button>
            <button
              onClick={() => resolveConflict("overwrite")}
              className="px-4 py-2 text-sm font-medium rounded-md bg-destructive text-destructive-foreground hover:bg-destructive/90 transition-colors"
            >
              Sobrescrever servidor
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Modal Interativo do Dossiê Técnico de Engenharia */}
      <EngineeringDossierModal
        projectId={projectId}
        open={dossierOpen}
        onOpenChange={setDossierOpen}
      />

      {/* Modal do Importador Universal Seguro (0 Créditos de IA) */}
      <UniversalImportModal
        open={importerOpen}
        onOpenChange={setImporterOpen}
        initialPayload={importerPayload}
        initialTab={importerTab}
        projectId={projectId}
      />
    </div>
  );
}

function CanvasFallback() {
  return (
    <div className="h-full w-full grid place-items-center text-[11px] text-muted-foreground">
      Carregando canvas...
    </div>
  );
}

function WorkspaceLoading() {
  return (
    <div className="flex-1 flex items-center justify-center bg-background">
      <div className="text-center space-y-3">
        <CircleNotch className="h-8 w-8 animate-spin text-primary mx-auto" />
        <p className="text-sm text-muted-foreground">Carregando projeto...</p>
      </div>
    </div>
  );
}

function WorkspaceEmptyState() {
  const router = useRouter();
  return (
    <div className="flex-1 flex items-center justify-center bg-background">
      <div className="max-w-md text-center space-y-4 px-6 py-8 rounded-md border border-border bg-card">
        <div className="w-10 h-10 mx-auto rounded-md border border-border bg-secondary flex items-center justify-center">
          <FolderOpen className="h-5 w-5 text-primary" />
        </div>
        <div>
          <h2 className="text-sm font-semibold">Nenhum projeto aberto</h2>
          <p className="mt-1 text-xs text-muted-foreground">
            Abra um projeto existente ou crie um novo para trabalhar no workspace industrial.
          </p>
        </div>
        <div className="flex gap-2 justify-center">
          <button
            onClick={() => router.navigate({ to: "/projects" })}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-primary text-primary-foreground text-xs font-medium hover:bg-primary/90 transition-colors"
          >
            <FolderOpen className="h-3.5 w-3.5" />
            Abrir projeto
          </button>
          <button
            onClick={() => router.navigate({ to: "/onboarding" })}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-border bg-background text-xs font-medium hover:bg-accent transition-colors"
          >
            <PlusCircle className="h-3.5 w-3.5" />
            Novo projeto
          </button>
        </div>
      </div>
    </div>
  );
}

/** `true`/`false` conforme a largura; `null` antes de medir (SSR/1º quadro). */
function useMinWidth(px: number): boolean | null {
  const [matches, setMatches] = useState<boolean | null>(null);
  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const mql = window.matchMedia(`(min-width: ${px}px)`);
    const update = () => setMatches(mql.matches);
    update();
    mql.addEventListener("change", update);
    return () => mql.removeEventListener("change", update);
  }, [px]);
  return matches;
}

/**
 * Celular: a linha "Auto-save · Prompt IA · Importar · Dossiê" vira um único botão
 * na barra de abas (ícone com o estado do salvamento + menu), liberando altura
 * para o canvas sem perder nenhuma ação.
 */
function MobileWorkspaceActions({
  loading,
  state,
  onOpenDossier,
  onOpenImporter,
  onOpenPrompt,
}: {
  loading: boolean;
  state: "idle" | "saving" | "saved" | "error";
  onOpenDossier: () => void;
  onOpenImporter: () => void;
  onOpenPrompt: () => void;
}) {
  const { t } = useI18n();
  const focusMode = useEditorStore((s) => s.focusMode);
  if (focusMode) return null;
  const busy = loading || state === "saving";
  const label = loading
    ? "Carregando projeto..."
    : state === "saving"
      ? "Salvando..."
      : state === "saved"
        ? "Salvo"
        : state === "error"
          ? "Erro ao salvar"
          : t("library.autosaveOn");
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          data-testid="mobile-workspace-actions"
          aria-label={`Ações do projeto — ${label}`}
          title={label}
          className="h-9 w-9 rounded grid place-items-center text-muted-foreground hover:text-foreground hover:bg-accent/50 relative"
        >
          {busy ? (
            <CircleNotch className="h-4 w-4 animate-spin" />
          ) : state === "error" ? (
            <WarningCircle className="h-4 w-4 text-destructive" />
          ) : (
            <DotsThreeVertical className="h-4 w-4" weight="bold" />
          )}
          {state === "saved" && !busy ? (
            <span className="absolute top-1.5 right-1.5 h-1.5 w-1.5 rounded-full bg-success" />
          ) : null}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        <DropdownMenuLabel className="text-[11px] font-normal text-muted-foreground">
          {label}
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={onOpenPrompt} className="min-h-9">
          <Robot className="h-4 w-4" /> Prompt IA Externa
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={onOpenImporter} className="min-h-9">
          <DownloadSimple className="h-4 w-4" /> Importar IA Externa
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={onOpenDossier} className="min-h-9">
          <FileText className="h-4 w-4" /> {t("library.dossier")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function SaveBadge({
  projectId,
  loading,
  state,
  onOpenDossier,
  onOpenImporter,
  onOpenPrompt,
}: {
  projectId: string | null;
  loading: boolean;
  state: "idle" | "saving" | "saved" | "error";
  onOpenDossier: () => void;
  onOpenImporter?: () => void;
  onOpenPrompt?: () => void;
}) {
  const { t } = useI18n();
  const focusMode = useEditorStore((s) => s.focusMode);
  if (!projectId || focusMode) return null;
  return (
    <div
      data-testid="save-badge"
      className="hidden md:flex h-7 px-3 items-center justify-between gap-2 text-[11px] text-muted-foreground border-b border-border bg-panel/40 overflow-x-auto scrollbar-none"
    >
      <div className="flex items-center gap-1.5 text-[10px] shrink-0">
        {loading ? (
          <>
            <CircleNotch className="h-3 w-3 animate-spin" /> Carregando projeto...
          </>
        ) : state === "saving" ? (
          <>
            <CircleNotch className="h-3 w-3 animate-spin" /> Salvando...
          </>
        ) : state === "saved" ? (
          <>
            <CheckCircle className="h-3 w-3 text-success" /> Salvo
          </>
        ) : state === "error" ? (
          <>
            <WarningCircle className="h-3 w-3 text-destructive" /> Erro ao salvar
          </>
        ) : (
          <>{t("library.autosaveOn")}</>
        )}
      </div>

      <div className="flex items-center gap-1.5 shrink-0">
        <button
          onClick={onOpenPrompt}
          className="inline-flex items-center gap-1.5 px-2 py-1.5 md:py-0.5 rounded text-[11px] font-semibold bg-blue-500/10 text-blue-600 dark:text-blue-400 hover:bg-blue-500/20 border border-blue-500/20 transition-all cursor-pointer shadow-xs whitespace-nowrap"
          title="Copiar prompt padronizado para ChatGPT, Claude ou DeepSeek (0 créditos)"
        >
          <Robot className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">Prompt IA Externa</span>
          <span className="sm:hidden">Prompt IA</span>
        </button>

        <button
          onClick={onOpenImporter}
          className="inline-flex items-center gap-1.5 px-2 py-1.5 md:py-0.5 rounded text-[11px] font-semibold bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/20 border border-emerald-500/20 transition-all cursor-pointer shadow-xs whitespace-nowrap"
          title="Importar projetos criados por IAs externas sem consumir créditos"
        >
          <DownloadSimple className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">Importar IA Externa</span>
          <span className="sm:hidden">Importar</span>
        </button>

        <button
          onClick={onOpenDossier}
          className="inline-flex items-center gap-1.5 px-2 py-1.5 md:py-0.5 rounded text-[11px] font-semibold bg-primary/10 text-primary hover:bg-primary/20 border border-primary/20 transition-all cursor-pointer shadow-xs whitespace-nowrap"
          title="Gerar Dossiê Técnico de Engenharia a partir do Canvas"
        >
          <FileText className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">{t("library.dossier")}</span>
          <span className="sm:hidden">Dossiê</span>
        </button>
      </div>
    </div>
  );
}
