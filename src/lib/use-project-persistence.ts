import { useHmiStore } from "@/lib/hmi/hmi-store";
import { useStudioStore } from "@/lib/studio/studio-store";
import { syncUnifiedDocToScada } from "@/lib/scada/canonical-bridge";
import { useScadaStore } from "@/lib/scada/scada-store";
import { useEffect, useRef, useState, useCallback } from "react";
import { useServerFn } from "@tanstack/react-start";
import { useProjectStore } from "@/lib/project-store";
import { useCurrentProject } from "@/lib/current-project";

import { useEditorStore } from "@/lib/editor/store";
import { useDiagramStore } from "@/lib/diagram/store";
import { usePlcStore } from "@/lib/plc/store";
import { migrateLegacyFbdIntoStudio } from "@/lib/compact-studio/integration/legacy-fbd-migration";
import { useUnifiedProjectStore } from "@/lib/model/unified-store";
import { loadProject, saveProject } from "@/lib/projects.functions";
import type { ProjectSnapshot } from "@/lib/projects.functions";
import type { DiagramDoc } from "@/lib/diagram/schema";
import type { PlcProject } from "@/lib/plc/types";
import type { IndustrialNode, IndustrialEdge } from "@/lib/project-store";
import {
  repairDiagramConnections,
  synthesizeDiagramDocFromProject,
} from "@/lib/diagram/connection/connection-repair-engine";
import { useAutosaveLog } from "@/lib/autosave-log";
import { toast } from "sonner";
import { createEmptyDoc } from "@/lib/diagram/model";

/**
 * Projeto LOCAL de desenvolvimento: abre VAZIO no navegador e NUNCA lê nem
 * grava no servidor (sem autosave). Não traz planta pronta — quem testa monta
 * o diagrama do zero, como o cliente.
 */
export const DEMO_PROJECT_ID = "00000000-0000-4000-8000-0000000000cc";
export function isDemoProject(projectId: string | null | undefined): boolean {
  return projectId === DEMO_PROJECT_ID;
}

interface LoadProjectResponse {
  snapshot: ProjectSnapshot;
  diagramId: string | null;
  version: number;
  project: {
    id: string;
    name: string;
    description: string | null;
    client: string | null;
    tenantId?: string;
  };
  /** `invalid` = o projeto salvo não pôde ser lido: salvar por cima é proibido. */
  snapshotStatus?: "ok" | "empty" | "invalid";
  snapshotIssues?: string[];
}

/** Mensagem exibida quando o projeto salvo existe mas não pôde ser lido. */
export const UNREADABLE_SNAPSHOT_MESSAGE =
  "O projeto salvo não pôde ser lido por esta versão do app. O salvamento automático foi bloqueado para não apagá-lo. Nada do que você fizer agora será gravado.";

/** Mensagem exibida quando o carregamento falhou (rede, permissão etc.). */
export const LOAD_FAILED_BLOCK_MESSAGE =
  "O projeto não foi carregado do servidor. O salvamento automático está bloqueado para não gravar dados errados por cima dele. Recarregue a página.";

export type SaveState = "idle" | "saving" | "saved" | "error";

export interface PersistenceConflict {
  message: string;
  occurredAt: number;
}

const AUTOSAVE_DEBOUNCE_MS = 2000;

export function useProjectPersistence(projectId: string | null) {
  const load = useServerFn(loadProject);
  const save = useServerFn(saveProject);
  const [saveState, setSaveState] = useState<SaveState>("idle");
  const [loading, setLoading] = useState(false);
  const [conflict, setConflict] = useState<PersistenceConflict | null>(null);

  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mountedRef = useRef(true);
  const savingRef = useRef(false);
  const pendingRef = useRef(false);
  const isHydratingRef = useRef(false);
  const currentVersionRef = useRef<number>(1);
  // Ref (e não o estado `conflict`): o `finally` de um salvamento em andamento
  // precisa ver o conflito ATUAL, não o capturado no closure.
  const conflictRef = useRef<PersistenceConflict | null>(null);
  const [blockedReason, setBlockedReason] = useState<string | null>(null);

  const blockPersistence = useCallback((reason: string | null) => {
    useProjectStore.getState().setPersistenceBlocked(reason);
    if (mountedRef.current) setBlockedReason(reason);
  }, []);

  // Track mount lifecycle to prevent setState after unmount.
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const performLoad = useCallback(async () => {
    if (!projectId) {
      useAutosaveLog.getState().log({
        kind: "skip:no-project",
        projectId: null,
        message: "Sem projectId — autosave desativado",
      });
      return;
    }

    if (isDemoProject(projectId)) {
      const ds = useDiagramStore.getState();
      // Só recarrega se o diagrama atual não for o local (preserva edições na sessão).
      if (ds.doc.id !== DEMO_PROJECT_ID) {
        ds.loadDoc(createEmptyDoc({ id: DEMO_PROJECT_ID }));
      }
      useProjectStore.getState().setProjectId(projectId);
      useAutosaveLog.getState().log({
        kind: "skip:no-project",
        projectId,
        message: "Projeto local de desenvolvimento — autosave desativado",
      });
      return;
    }

    setLoading(true);
    isHydratingRef.current = true;
    // Até o servidor responder com um snapshot legível, nada é salvo: os stores
    // ainda têm dados de outro projeto (ou o modelo inicial).
    blockPersistence(LOAD_FAILED_BLOCK_MESSAGE);
    useAutosaveLog.getState().log({
      kind: "load:start",
      projectId,
      message: "Carregando snapshot do servidor…",
    });

    try {
      const res: LoadProjectResponse = await load({ data: { projectId } });
      if (!mountedRef.current) return;
      const snap = res.snapshot;
      currentVersionRef.current = res.version ?? 1;
      conflictRef.current = null;
      setConflict(null);

      useProjectStore
        .getState()
        .hydrateSnapshot(
          snap.project.nodes as IndustrialNode[],
          snap.project.edges as IndustrialEdge[],
          snap.project.tags,
        );
      useProjectStore.getState().setProjectId(projectId);
      // Programação do Studio IEC: agora vem do servidor (antes só do navegador).
      useStudioStore
        .getState()
        .hydrateFromServer(projectId, (snap as { iecStudio?: unknown }).iecStudio);
      // Tela HMI de processo (Zod no store; inválida abre vazia).
      useHmiStore.getState().hydrate((snap as { hmiProcess?: unknown }).hmiProcess);

      const ds = useDiagramStore.getState();
      let loadedDiagramDoc = snap.diagram as DiagramDoc | undefined;
      if (loadedDiagramDoc && diagramDocHasContent(loadedDiagramDoc)) {
        // Se houver nós mas as conexões estiverem vazias ou desconectadas, repara
        if (
          Object.keys(loadedDiagramDoc.nodes ?? {}).length > 1 &&
          (!loadedDiagramDoc.edges || Object.keys(loadedDiagramDoc.edges).length === 0)
        ) {
          const repaired = repairDiagramConnections(loadedDiagramDoc);
          loadedDiagramDoc = repaired.repairedDoc;
        }
        ds.loadDoc(loadedDiagramDoc);
      } else if (snap.project?.nodes && snap.project.nodes.length > 0) {
        // Fallback: Sintetiza DiagramDoc completo a partir do grafo do projeto
        const synthDoc = synthesizeDiagramDocFromProject(
          snap.project.nodes as IndustrialNode[],
          snap.project.edges as IndustrialEdge[],
        );
        ds.loadDoc(synthDoc);
      } else {
        ds.resetDoc();
      }

      useEditorStore.getState().hydrateSnapshot({
        editorTags: snap.editor.tags,
        rungs: snap.editor.rungs,
        fbdNodes: snap.editor.fbdNodes,
        fbdEdges: snap.editor.fbdEdges,
        fbdSim: snap.editor.fbdSim ?? null,
      });

      const scadaLayout = snap.project.scadaLayout;
      if (scadaLayout?.nodes?.length || scadaLayout?.edges?.length) {
        useProjectStore
          .getState()
          .hydrateScadaLayout(
            scadaLayout.nodes as IndustrialNode[],
            scadaLayout.edges as IndustrialEdge[],
          );
      }

      if (snap.plc) {
        usePlcStore.getState().setProject(snap.plc as PlcProject);
      }
      // Projeto aberto = projeto atual (barra superior, "Salvar versão").
      // Antes ninguém definia isto e "Salvar versão" sempre dizia "Nenhum projeto ativo".
      useCurrentProject.getState().setProject({
        id: res.project.id,
        name: res.project.name,
        client: res.project.client ?? null,
      });

      const unifiedDoc = useUnifiedProjectStore.getState().hydrateFromV2Snapshot(
        snap,
        {
          id: res.project.id,
          name: res.project.name,
          description: res.project.description,
          client: res.project.client,
        },
        { syncLegacy: false },
      );
      // Base única de tags/alarmes: o SCADA, o editor HMI e o modo Alarmes
      // passam a operar no MESMO contexto do projeto aberto.
      useProjectStore.getState().setProjectTenantId(res.project.tenantId ?? null);
      if (res.project.tenantId) {
        syncUnifiedDocToScada(unifiedDoc, res.project.tenantId);
        // Projetos salvos: tags do editor HMI viram tags da base única.
        if (snap.project.tags) useScadaStore.getState().registerSavedTags(snap.project.tags);
      }

      // Clean dirty flags across stores
      useProjectStore.getState().markSaved();
      useEditorStore.getState().markSaved();
      useUnifiedProjectStore.getState().markSaved();

      // FBD e Studio são um só editor: lógica salva no formato antigo do FBD
      // passa para uma página do FB Electric Studio. Fica "sujo" de propósito,
      // para o autosave gravar a migração uma única vez.
      const fbdMigration = migrateLegacyFbdIntoStudio();
      if (fbdMigration) {
        useAutosaveLog.getState().log({
          kind: "load:success",
          projectId,
          message: `FBD antigo migrado para o FB Electric Studio (${fbdMigration.importedNodes} blocos, ${fbdMigration.importedConnections} ligações)`,
          meta: { skipped: fbdMigration.skipped.length },
        });
      }

      if (res.snapshotStatus === "invalid") {
        // Mantém o bloqueio: o snapshot devolvido é vazio e salvá-lo apagaria
        // o projeto real (auditoria 2026-12-17, F-1).
        blockPersistence(UNREADABLE_SNAPSHOT_MESSAGE);
        useAutosaveLog.getState().log({
          kind: "load:error",
          projectId,
          message: `Snapshot ilegível — salvamento bloqueado (${(res.snapshotIssues ?? []).join("; ")})`,
        });
        toast.error(UNREADABLE_SNAPSHOT_MESSAGE, { duration: Infinity });
        return;
      }
      blockPersistence(null);

      const diagramDoc = snap.diagram as DiagramDoc | undefined;
      useAutosaveLog.getState().log({
        kind: "load:success",
        projectId,
        message: "Snapshot carregado e canvas sincronizado",
        meta: {
          projectNodes: (snap.project.nodes ?? []).length,
          projectEdges: (snap.project.edges ?? []).length,
          diagramNodes: diagramDoc ? Object.keys(diagramDoc.nodes ?? {}).length : 0,
          diagramEdges: diagramDoc ? Object.keys(diagramDoc.edges ?? {}).length : 0,
          voltaiComponents: 0,
        },
      });
    } catch (e: unknown) {
      if (!mountedRef.current) return;
      const message = e instanceof Error ? e.message : String(e);
      useAutosaveLog.getState().log({
        kind: "load:error",
        projectId,
        message: `Falha ao carregar: ${message}`,
      });
      toast.error(`Falha ao carregar projeto: ${message}`);
    } finally {
      if (mountedRef.current) {
        setLoading(false);
      }
      // Limpa flag de hidratação no próximo tick para que nenhum evento
      // disparado durante a montagem inicie um autosave fantasma
      queueMicrotask(() => {
        isHydratingRef.current = false;
      });
    }
  }, [projectId, load, blockPersistence]);

  // Load on mount / id change
  useEffect(() => {
    performLoad();
  }, [performLoad]);

  // Debounced auto-save when dirty
  useEffect(() => {
    if (!projectId || isDemoProject(projectId)) return;

    const schedule = (reason: string) => {
      if (isHydratingRef.current) return;
      if (useProjectStore.getState().persistenceBlocked) return;
      if (timer.current) clearTimeout(timer.current);
      useAutosaveLog.getState().log({
        kind: "schedule",
        projectId,
        message: `Mudança detectada (${reason}) — autosave em ${AUTOSAVE_DEBOUNCE_MS}ms`,
      });
      timer.current = setTimeout(flush, AUTOSAVE_DEBOUNCE_MS);
    };

    const flush = async () => {
      // Coalesce: if a save is in flight, mark pending and let it re-trigger after.
      if (savingRef.current) {
        pendingRef.current = true;
        return;
      }
      const blocked = useProjectStore.getState().persistenceBlocked;
      if (blocked) {
        useAutosaveLog.getState().log({ kind: "save:error", projectId, message: blocked });
        return;
      }
      const ps = useProjectStore.getState();
      const es = useEditorStore.getState();
      const us = useUnifiedProjectStore.getState();

      const snapshot = buildProjectSnapshot();
      savingRef.current = true;
      if (mountedRef.current) setSaveState("saving");
      const diagramNodes = Object.keys(snapshot.diagram?.nodes ?? {}).length;
      const diagramEdges = Object.keys(snapshot.diagram?.edges ?? {}).length;
      useAutosaveLog.getState().log({
        kind: "save:start",
        projectId,
        message: "Salvando snapshot…",
        meta: {
          projectNodes: snapshot.project.nodes.length,
          projectEdges: snapshot.project.edges.length,
          diagramNodes,
          diagramEdges,
        },
      });
      const startedAt = performance.now();
      try {
        const res = await save({
          data: {
            projectId,
            snapshot,
            expectedVersion: currentVersionRef.current,
          },
        });
        currentVersionRef.current = res.version;
        ps.markSaved();
        es.markSaved();
        us.markSaved();
        useHmiStore.getState().markSaved();
        useStudioStore.getState().markPersisted(true);
        conflictRef.current = null;
        if (mountedRef.current) {
          setSaveState("saved");
          setConflict(null);
        }
        useAutosaveLog.getState().log({
          kind: "save:success",
          projectId,
          message: `Salvo v${res.version} em ${Math.round(performance.now() - startedAt)}ms`,
          meta: { diagramNodes, diagramEdges },
        });
      } catch (e: unknown) {
        const message = e instanceof Error ? e.message : String(e);
        useStudioStore.getState().markPersisted(false);
        if (mountedRef.current) {
          setSaveState("error");
          if (message.includes("SNAPSHOT_UNREADABLE")) {
            blockPersistence(UNREADABLE_SNAPSHOT_MESSAGE);
            toast.error(UNREADABLE_SNAPSHOT_MESSAGE, { duration: Infinity });
          } else if (message.includes("VERSION_CONFLICT")) {
            conflictRef.current = { message, occurredAt: Date.now() };
            setConflict(conflictRef.current);
            toast.error("Conflito de versão: o projeto foi alterado externamente.");
          } else {
            toast.error(`Falha ao salvar: ${message}`);
          }
        }
        useAutosaveLog.getState().log({
          kind: "save:error",
          projectId,
          message,
        });
      } finally {
        savingRef.current = false;
        if (pendingRef.current && !conflictRef.current) {
          pendingRef.current = false;
          schedule("retry-coalesced");
        }
      }
    };

    const unsub = useProjectStore.subscribe((s, prev) => {
      if (isHydratingRef.current) return;
      if (!s.dirty || s.dirty === prev.dirty) return;
      schedule("project-store");
    });

    const unsub3 = useEditorStore.subscribe((s, prev) => {
      if (isHydratingRef.current) return;
      if (!s.dirty || s.dirty === prev.dirty) return;
      schedule("editor-store");
    });

    const unsub4 = useDiagramStore.subscribe((s, prev) => {
      if (isHydratingRef.current) return;
      if (s.doc === prev.doc) return;
      schedule("diagram-store");
    });

    const unsub5 = usePlcStore.subscribe((s, prev) => {
      if (isHydratingRef.current) return;
      if (s.project === prev.project) return;
      schedule("plc-store");
    });

    const unsub7 = useHmiStore.subscribe((s, prev) => {
      if (isHydratingRef.current) return;
      if (s.doc === prev.doc || !s.dirty) return;
      schedule("hmi-store");
    });

    const unsub6 = useUnifiedProjectStore.subscribe((s, prev) => {
      if (isHydratingRef.current) return;
      if (!s.dirty || s.dirty === prev.dirty) return;
      schedule("unified-store");
    });

    const unsub8 = useStudioStore.subscribe((s, prev) => {
      if (isHydratingRef.current) return;
      if (s.saveRevision === prev.saveRevision) return;
      schedule("iec-studio");
    });

    return () => {
      unsub8();
      unsub();
      unsub3();
      unsub4();
      unsub5();
      unsub6();
      unsub7();
      if (timer.current) {
        clearTimeout(timer.current);
        timer.current = null;
      }
      pendingRef.current = false;
    };
  }, [projectId, save, blockPersistence]);

  const resolveConflict = useCallback(
    async (resolution: "reload" | "overwrite") => {
      if (!projectId) return;
      if (resolution === "reload") {
        setConflict(null);
        await performLoad();
        toast.info("Projeto recarregado a partir do servidor.");
      } else if (resolution === "overwrite") {
        const blocked = useProjectStore.getState().persistenceBlocked;
        if (blocked) {
          toast.error(blocked);
          return;
        }
        try {
          setSaveState("saving");
          const snapshot = buildProjectSnapshot();
          const res = await save({
            data: {
              projectId,
              snapshot,
              force: true,
            },
          });
          currentVersionRef.current = res.version;
          useProjectStore.getState().markSaved();
          useEditorStore.getState().markSaved();
          useUnifiedProjectStore.getState().markSaved();
          useHmiStore.getState().markSaved();
          conflictRef.current = null;
          setSaveState("saved");
          setConflict(null);
          toast.success("Projeto salvo sobrescrevendo a versão do servidor.");
        } catch (e: unknown) {
          setSaveState("error");
          toast.error(`Falha ao sobrescrever: ${e instanceof Error ? e.message : String(e)}`);
        }
      }
    },
    [projectId, performLoad, save],
  );

  return {
    loading,
    saveState,
    conflict,
    resolveConflict,
    /** Não nulo: o salvamento está bloqueado (motivo para exibir ao usuário). */
    blockedReason,
    reloadProject: performLoad,
    currentVersion: currentVersionRef.current,
  };
}

export async function snapshotVersion(
  projectId: string,
  save: ReturnType<typeof useServerFn<typeof saveProject>>,
) {
  const blocked = useProjectStore.getState().persistenceBlocked;
  if (blocked) throw new Error(blocked);
  const snapshot = buildProjectSnapshot();
  return save({ data: { projectId, snapshot, createVersion: true, force: true } });
}

/**
 * O diagrama salvo tem algo a carregar: equipamentos OU a configuração do
 * desenho/rede (o assistente de novo quadro cria folha, carimbo e dados da
 * rede antes de qualquer equipamento — antes isso era descartado ao abrir).
 */
export function diagramDocHasContent(doc: Partial<DiagramDoc>): boolean {
  if (Object.keys(doc.nodes ?? {}).length > 0) return true;
  return Boolean(doc.metadata?.drawing || doc.metadata?.network);
}

export function buildProjectSnapshot(): ProjectSnapshot {
  const ps = useProjectStore.getState();
  const es = useEditorStore.getState();
  const ds = useDiagramStore.getState();
  const pls = usePlcStore.getState();
  const us = useUnifiedProjectStore.getState();

  return {
    schemaVersion: 3,
    project: {
      nodes: ps.nodes,
      edges: ps.edges,
      tags: ps.tags,
      scadaLayout: {
        nodes: ps.nodes.filter(
          (n) => n.category === "inst" || n.category === "logic" || n.category === "mech",
        ),
        edges: ps.edges,
      },
    },
    // Slot legado mantido por retrocompatibilidade
    voltai: { components: [], edges: [] },
    editor: {
      tags: es.editorTags,
      rungs: es.rungs,
      fbdNodes: es.fbdNodes,
      fbdEdges: es.fbdEdges,
      fbdSim: es.fbdSim,
    },
    diagram: ds.doc as DiagramDoc,
    plc: pls.project as PlcProject,
    studies: us.doc.studies,
    controlBindings: us.doc.engineering.controlBindings,
    diagnostics: us.doc.diagnostics,
    unifiedDoc: us.doc,
    compactStudio: us.doc.compactStudio,
    hmiProcess: useHmiStore.getState().doc,
    // Sempre presente quando existir no servidor: se o Studio IEC não foi
    // aberto, devolve a seção como veio (nunca é apagada por omissão).
    iecStudio: useStudioStore
      .getState()
      .getSnapshotSection(ps.projectId) as ProjectSnapshot["iecStudio"],
  };
}
