// Project server functions — CRUD operations for industrial projects
import { HmiDocSchema } from "@/lib/hmi/hmi-model";
import { createServerFn } from "@tanstack/react-start";
import {
  buildNewBoardDiagram,
  NewBoardSetupSchema,
  type NewBoardSetup,
} from "@/lib/onboarding/new-board";
import { z } from "zod";
import { requireSupabaseAuth, requireActiveSession } from "@/integrations/supabase/auth-middleware";
import type { AuthContext } from "@/integrations/supabase/auth-middleware";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import type { Json } from "@/integrations/supabase/types";
import { CompactProgramModelSchema } from "@/lib/compact-studio/domain/schemas";
import { dbError, dbErrorMessage } from "@/lib/security/db-error";

// ── Types ──────────────────────────────────────────────────────

export interface ProjectListItem {
  id: string;
  name: string;
  description: string | null;
  status: string | null;
  client: string | null;
  updated_at: string;
}

export interface ProjectDetail {
  id: string;
  name: string;
  description: string | null;
  client: string | null;
}

export interface DiagramSnapshot {
  project: {
    nodes: Json[];
    edges: Json[];
  };
  voltai: {
    components: Json[];
    edges: Json[];
  };
}

export interface SaveResult {
  diagramId: string;
  version: number;
  savedAt: string;
}

// ── Schemas ────────────────────────────────────────────────────

export const CURRENT_SNAPSHOT_VERSION = 3;

const RuntimeTagSchema = z.union([z.number(), z.boolean(), z.string()]);

export const SnapshotSchema = z
  .object({
    schemaVersion: z.number().int().positive().default(CURRENT_SNAPSHOT_VERSION),
    project: z
      .object({
        nodes: z.array(z.any()).default([]),
        edges: z.array(z.any()).default([]),
        tags: z.record(z.string(), RuntimeTagSchema).default({}),
        scadaLayout: z
          .object({
            nodes: z.array(z.any()).default([]),
            edges: z.array(z.any()).default([]),
          })
          .default({ nodes: [], edges: [] }),
      })
      .default({ nodes: [], edges: [], tags: {}, scadaLayout: { nodes: [], edges: [] } }),
    voltai: z
      .object({
        components: z.array(z.any()).default([]),
        edges: z.array(z.any()).default([]),
      })
      .default({ components: [], edges: [] }),
    editor: z
      .object({
        tags: z.record(z.string(), z.any()).default({}),
        rungs: z.array(z.any()).default([]),
        fbdNodes: z.array(z.any()).default([]),
        fbdEdges: z.array(z.any()).default([]),
        fbdSim: z
          .object({
            scans: z.number().int().nonnegative(),
            elapsedMs: z.number().nonnegative(),
            variables: z.record(z.string(), z.union([z.boolean(), z.number(), z.string()])),
            states: z.record(
              z.string(),
              z.record(z.string(), z.union([z.boolean(), z.number(), z.string()])),
            ),
            outputs: z.record(
              z.string(),
              z.record(z.string(), z.union([z.boolean(), z.number(), z.string()])),
            ),
            inputs: z.record(z.string(), z.boolean()),
          })
          .nullable()
          .optional(),
      })
      .default({ tags: {}, rungs: [], fbdNodes: [], fbdEdges: [] }),
    diagram: z.any().optional(),
    plc: z
      .object({
        vendor: z.string().default("siemens"),
        rack: z.any().default({}),
        variables: z.array(z.any()).default([]),
        programBlocks: z.array(z.any()).default([]),
        cycleTimeMs: z.number().default(10),
        /** Mapa de E/S do Runtime; validado por IoMapSchema ao usar. */
        ioMap: z.any().optional(),
      })
      .default({
        vendor: "siemens",
        rack: { id: "rack-1", label: "Rack Principal", modules: [] },
        variables: [],
        programBlocks: [],
        cycleTimeMs: 10,
      }),
    studies: z.record(z.string(), z.any()).optional(),
    controlBindings: z.record(z.string(), z.any()).optional(),
    diagnostics: z.array(z.any()).optional(),
    unifiedDoc: z.any().optional(),
    compactStudio: CompactProgramModelSchema.optional(),
    /**
     * Programação do Studio IEC (ST/SFC/movimento/segurança). Validada pelo
     * `IndustrialProjectSchema` ao abrir no Studio; aqui é guardada como veio
     * para que um formato antigo nunca invalide o projeto inteiro.
     */
    iecStudio: z.json().optional(),
    /** Tela HMI de processo (editor HMI). Validada também ao abrir. */
    hmiProcess: HmiDocSchema.optional().catch(undefined),
  })
  .passthrough()
  .transform((snapshot) => ({
    ...snapshot,
    schemaVersion: snapshot.schemaVersion ?? CURRENT_SNAPSHOT_VERSION,
  }));

export type ProjectSnapshot = z.infer<typeof SnapshotSchema>;

const EMPTY_SNAPSHOT: ProjectSnapshot = {
  schemaVersion: CURRENT_SNAPSHOT_VERSION,
  project: { nodes: [], edges: [], tags: {}, scadaLayout: { nodes: [], edges: [] } },
  voltai: { components: [], edges: [] },
  editor: { tags: {}, rungs: [], fbdNodes: [], fbdEdges: [] },
  plc: {
    vendor: "siemens",
    rack: { id: "rack-1", label: "Rack Principal", modules: [] },
    variables: [],
    programBlocks: [],
    cycleTimeMs: 10,
  },
  studies: {},
  controlBindings: {},
  diagnostics: [],
};

/** Até quantos problemas de validação o servidor devolve ao cliente. */
const MAX_SNAPSHOT_ISSUES = 10;

export type SnapshotReadStatus = "ok" | "empty" | "invalid";

export interface SnapshotReadResult {
  status: SnapshotReadStatus;
  snapshot: ProjectSnapshot;
  /** Caminhos do snapshot que falharam (sem valores), para diagnóstico. */
  issues: string[];
}

/**
 * Lê o snapshot salvo SEM mascarar falhas. Antes, um snapshot inválido virava
 * projeto vazio em silêncio e o primeiro autosave apagava o projeto real
 * (auditoria 2026-12-17, F-1). Agora o chamador sabe que é `invalid`.
 */
export function readStoredSnapshot(raw: unknown): SnapshotReadResult {
  if (raw === null || raw === undefined) {
    return { status: "empty", snapshot: EMPTY_SNAPSHOT, issues: [] };
  }
  const parsed = SnapshotSchema.safeParse(raw);
  if (parsed.success) return { status: "ok", snapshot: parsed.data, issues: [] };
  const issues = parsed.error.issues
    .slice(0, MAX_SNAPSHOT_ISSUES)
    .map((i) => `${i.path.map(String).join(".") || "(raiz)"}: ${i.code}`);
  return { status: "invalid", snapshot: EMPTY_SNAPSHOT, issues };
}

// ── Helpers ────────────────────────────────────────────────────

export async function ensureTenant(
  supabase: SupabaseClient<Database>,
  userId: string,
  _claims?: Record<string, unknown>,
): Promise<string> {
  if (!userId || typeof userId !== "string" || !userId.trim()) {
    throw new Error("Unauthorized: Authentication required");
  }

  // 1. Verificar se o usuário já possui tenant_id vinculado no perfil
  const { data: profile, error: profileReadError } = await supabase
    .from("profiles")
    .select("tenant_id")
    .eq("id", userId)
    .maybeSingle();

  if (profileReadError) {
    throw dbError("Falha ao consultar perfil do usuário", profileReadError);
  }

  if (profile?.tenant_id) {
    return profile.tenant_id;
  }

  // 2. Verificar se já existe associação válida em tenant_memberships para este usuário
  const { data: existingMembership, error: membershipReadError } = await supabase
    .from("tenant_memberships")
    .select("tenant_id, role")
    .eq("user_id", userId)
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();

  if (membershipReadError) {
    throw dbError("Falha ao consultar membros do workspace", membershipReadError);
  }

  if (existingMembership?.tenant_id) {
    await supabase
      .from("profiles")
      .update({
        tenant_id: existingMembership.tenant_id,
        updated_at: new Date().toISOString(),
      })
      .eq("id", userId);
    return existingMembership.tenant_id;
  }

  // 3. Provisionar workspace pessoal via RPC autenticada idempotente (RLS / SECURITY DEFINER)
  const { data: rpcTenantId, error: rpcError } = await supabase.rpc(
    "bootstrap_personal_tenant_if_missing",
  );

  if (rpcError) {
    throw dbError("Não foi possível provisionar o workspace pessoal", rpcError);
  }

  if (typeof rpcTenantId === "string" && rpcTenantId.trim().length > 0) {
    return rpcTenantId.trim();
  }

  const { data: refreshedProfile, error: refreshError } = await supabase
    .from("profiles")
    .select("tenant_id")
    .eq("id", userId)
    .maybeSingle();

  if (refreshError) {
    throw dbError("Falha ao confirmar workspace provisionado", refreshError);
  }

  if (refreshedProfile?.tenant_id) {
    return refreshedProfile.tenant_id;
  }

  throw new Error("Não foi possível provisionar o workspace pessoal do usuário.");
}

export interface CreateProjectInput {
  name: string;
  description?: string;
  client?: string;
  /** Assistente "Novo prontuário/quadro": folha, carimbo, rede e exemplo opcional. */
  board?: NewBoardSetup;
}

/** Snapshot inicial: vazio, ou com o diagrama montado pelo assistente. */
export function initialProjectSnapshot(data: CreateProjectInput, now?: Date): ProjectSnapshot {
  if (!data.board) return EMPTY_SNAPSHOT;
  const diagram = buildNewBoardDiagram({
    projectName: data.name,
    client: data.client,
    setup: data.board,
    now,
  });
  return { ...EMPTY_SNAPSHOT, diagram };
}

export async function createProjectRecord(
  authCtx: Pick<AuthContext, "supabase" | "userId" | "claims">,
  data: CreateProjectInput,
): Promise<{ id: string; name: string; client: string | null }> {
  const { supabase, userId, claims } = authCtx;
  if (!userId) {
    throw new Error("Unauthorized: Authentication required");
  }
  // Monta o diagrama ANTES de gravar: dado inválido não deixa projeto pela metade.
  const initialSnapshot = initialProjectSnapshot(data);

  const tenant_id = await ensureTenant(supabase, userId, claims);

  const { data: tenant } = await supabase
    .from("tenants")
    .select("plan")
    .eq("id", tenant_id)
    .maybeSingle();
  const planName = tenant?.plan ?? "free";
  const { data: limits } = await supabase
    .from("plan_limits")
    .select("max_projects")
    .eq("plan", planName)
    .maybeSingle();
  const maxProjects = limits?.max_projects ?? 3;
  if (maxProjects >= 0) {
    const { count } = await supabase
      .from("projects")
      .select("id", { count: "exact", head: true })
      .eq("tenant_id", tenant_id);
    if ((count ?? 0) >= maxProjects) {
      if (planName === "free") {
        throw new Error("Limite de 3 projetos atingido. Faça upgrade para continuar.");
      }
      throw new Error(
        `Limite de ${maxProjects} projetos atingido no plano ${planName}. Faça upgrade em /settings/billing.`,
      );
    }
  }

  const { data: row, error } = await supabase
    .from("projects")
    .insert({
      name: data.name,
      description: data.description ?? null,
      status: "active",
      created_by: userId,
      tenant_id,
      metadata: data.client ? { client: data.client } : {},
    })
    .select("id, name, metadata")
    .single();
  if (error) throw dbError("createProjectRecord", error);

  const { error: diagramError } = await supabase.from("diagrams").insert({
    project_id: row.id,
    name: "main",
    version: 1,
    canvas_data: initialSnapshot as unknown as Json,
  });

  if (diagramError) {
    // Evitar registro órfão/inconsistente caso a criação do diagrama inicial falhe
    await supabase.from("projects").delete().eq("id", row.id);
    throw dbError("Falha ao criar diagrama do projeto", diagramError);
  }

  const metadata = row.metadata as Record<string, unknown> | null;
  return {
    id: row.id,
    name: row.name,
    client: (metadata?.client as string | null) ?? null,
  };
}

// ── Server Functions ───────────────────────────────────────────

export const listProjects = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const authCtx = context as unknown as AuthContext;
    const { supabase } = authCtx;
    const { data, error } = await supabase
      .from("projects")
      .select("id, name, description, status, metadata, updated_at")
      .order("updated_at", { ascending: false })
      .limit(100);
    if (error) throw dbError("listProjects", error);
    return {
      projects: (data ?? []).map((p) => ({
        id: p.id,
        name: p.name,
        description: p.description,
        status: p.status,
        client: ((p.metadata as Record<string, unknown> | null)?.client as string | null) ?? null,
        updated_at: p.updated_at,
      })),
    };
  });

export const createProject = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(
    z.object({
      name: z.string().min(1).max(200),
      description: z.string().max(2000).optional(),
      client: z.string().max(200).optional(),
      board: NewBoardSetupSchema.optional(),
    }),
  )
  .handler(async ({ data, context }) => {
    const authCtx = context as unknown as AuthContext;
    return createProjectRecord(authCtx, data);
  });

export const loadProject = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(z.object({ projectId: z.guid() }))
  .handler(async ({ data, context }) => {
    const authCtx = context as unknown as AuthContext;
    const { supabase } = authCtx;
    const { data: project, error: pErr } = await supabase
      .from("projects")
      .select("id, name, description, metadata, updated_at, tenant_id")
      .eq("id", data.projectId)
      .maybeSingle();
    if (pErr) throw dbError("loadProject", pErr);
    if (!project) throw new Error("Projeto não encontrado");

    const { data: diagram } = await supabase
      .from("diagrams")
      .select("id, canvas_data, version, updated_at")
      .eq("project_id", data.projectId)
      .order("updated_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    const read = readStoredSnapshot(diagram?.canvas_data);
    if (read.status === "invalid") {
      console.error(
        `[loadProject] snapshot ilegível no projeto ${data.projectId}: ${read.issues.join("; ")}`,
      );
    }
    const metadata = project.metadata as Record<string, unknown> | null;
    return {
      project: {
        id: project.id,
        name: project.name,
        description: project.description,
        client: (metadata?.client as string | null) ?? null,
        tenantId: project.tenant_id as string,
      },
      diagramId: diagram?.id ?? null,
      version: diagram?.version ?? 1,
      snapshot: read.snapshot,
      /**
       * `invalid`: o projeto salvo não pôde ser lido. O cliente NÃO pode salvar
       * por cima (o snapshot devolvido é vazio só para a tela não quebrar).
       */
      snapshotStatus: read.status,
      snapshotIssues: read.issues,
    };
  });

export interface SaveProjectInput {
  projectId: string;
  snapshot: ProjectSnapshot;
  expectedVersion?: number;
  force?: boolean;
  createVersion?: boolean;
}

export async function saveProjectRecord(
  authCtx: Pick<AuthContext, "supabase" | "userId">,
  data: SaveProjectInput,
): Promise<{ diagramId: string; version: number; savedAt: string; versionError?: string }> {
  const { supabase, userId } = authCtx;

  const { data: existing } = await supabase
    .from("diagrams")
    .select("id, version")
    .eq("project_id", data.projectId)
    .order("updated_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (
    !data.force &&
    data.expectedVersion !== undefined &&
    existing &&
    existing.version !== undefined &&
    existing.version !== data.expectedVersion
  ) {
    throw new Error(
      `VERSION_CONFLICT: O projeto foi alterado no servidor (versão atual: ${existing.version}, versão esperada: ${data.expectedVersion}).`,
    );
  }

  let diagramId: string;
  let nextVersion: number;
  if (existing) {
    diagramId = existing.id;
    nextVersion = (existing.version ?? 1) + 1;
    // Atualização condicional pela versão lida: se outro salvamento entrou
    // entre a leitura e a escrita (ou o RLS negou a linha), nenhuma linha muda
    // e o chamador recebe erro — antes a corrida sobrescrevia em silêncio e um
    // usuário sem permissão via "salvo" com 0 linhas gravadas (F-2).
    let update = supabase
      .from("diagrams")
      .update({
        canvas_data: data.snapshot as unknown as Json,
        version: nextVersion,
        updated_at: new Date().toISOString(),
      })
      .eq("id", diagramId);
    update =
      existing.version === null || existing.version === undefined
        ? update.is("version", null)
        : update.eq("version", existing.version);
    const { data: updatedRows, error } = await update.select("id");
    if (error) throw dbError("saveProjectRecord", error);
    if (!updatedRows || updatedRows.length !== 1) {
      throw new Error(
        "VERSION_CONFLICT: O projeto foi alterado por outra sessão durante o salvamento, ou você não tem permissão para editá-lo.",
      );
    }
  } else {
    nextVersion = 1;
    const { data: row, error } = await supabase
      .from("diagrams")
      .insert({
        project_id: data.projectId,
        name: "main",
        version: 1,
        canvas_data: data.snapshot as unknown as Json,
      })
      .select("id, version")
      .single();
    if (error) throw dbError("saveProjectRecord", error);
    diagramId = row.id;
    nextVersion = row.version;
  }

  const { error: touchError } = await supabase
    .from("projects")
    .update({ updated_at: new Date().toISOString() })
    .eq("id", data.projectId);
  // O diagrama já foi gravado; a data do projeto é só para ordenação da lista.
  if (touchError) console.warn("[saveProject] projects.updated_at:", touchError.message);

  let versionError: string | undefined;
  if (data.createVersion) {
    const { data: last } = await supabase
      .from("project_versions")
      .select("version_number")
      .eq("project_id", data.projectId)
      .order("version_number", { ascending: false })
      .limit(1)
      .maybeSingle();
    const next = (last?.version_number ?? 0) + 1;
    const { error: versionInsertError } = await supabase.from("project_versions").insert({
      project_id: data.projectId,
      version_number: next,
      snapshot: data.snapshot as unknown as Json,
      created_by: userId,
    });
    // O diagrama foi salvo; só a cópia no histórico falhou. Não lança (o
    // cliente reenviaria com versão antiga e daria conflito), mas avisa.
    if (versionInsertError) versionError = dbErrorMessage("saveProjectRecord", versionInsertError);
  }

  return {
    diagramId,
    version: nextVersion,
    savedAt: new Date().toISOString(),
    ...(versionError ? { versionError } : {}),
  };
}

export const saveProject = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(
    z.object({
      projectId: z.guid(),
      snapshot: SnapshotSchema,
      expectedVersion: z.number().int().positive().optional(),
      force: z.boolean().optional(),
      createVersion: z.boolean().optional(),
    }),
  )
  .handler(async ({ data, context }) => {
    const authCtx = context as unknown as AuthContext;
    // Defesa no servidor (F-1): o salvamento comum não pode sobrescrever um
    // snapshot que o próprio app não consegue ler. Só `force` (ação explícita
    // do usuário, ex.: "sobrescrever com a minha versão") passa.
    if (!data.force) {
      const { data: current, error: readError } = await authCtx.supabase
        .from("diagrams")
        .select("canvas_data")
        .eq("project_id", data.projectId)
        .order("updated_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (readError) throw dbError("saveProject", readError);
      if (current && readStoredSnapshot(current.canvas_data).status === "invalid") {
        throw new Error(
          "SNAPSHOT_UNREADABLE: O projeto salvo não pôde ser lido por esta versão do app. O salvamento automático foi bloqueado para não apagá-lo.",
        );
      }
    }
    return saveProjectRecord(authCtx, data);
  });

export const duplicateProject = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(z.object({ projectId: z.guid() }))
  .handler(async ({ data, context }) => {
    const authCtx = context as unknown as AuthContext;
    const { supabase, userId, claims } = authCtx;
    const tenant_id = await ensureTenant(supabase, userId, claims);

    // Fetch original project
    const { data: original, error: pErr } = await supabase
      .from("projects")
      .select("id, name, description, metadata")
      .eq("id", data.projectId)
      .maybeSingle();
    if (pErr) throw dbError("duplicateProject", pErr);
    if (!original) throw new Error("Projeto não encontrado");

    // Enforce plan_limits.max_projects
    const { data: tenant } = await supabase
      .from("tenants")
      .select("plan")
      .eq("id", tenant_id)
      .maybeSingle();
    const planName = tenant?.plan ?? "free";
    const { data: limits } = await supabase
      .from("plan_limits")
      .select("max_projects")
      .eq("plan", planName)
      .maybeSingle();
    const maxProjects = limits?.max_projects ?? 3;
    if (maxProjects >= 0) {
      const { count } = await supabase
        .from("projects")
        .select("id", { count: "exact", head: true })
        .eq("tenant_id", tenant_id);
      if ((count ?? 0) >= maxProjects) {
        throw new Error(
          planName === "free"
            ? "Limite de 3 projetos atingido. Faça upgrade para continuar."
            : `Limite de ${maxProjects} projetos atingido.`,
        );
      }
    }

    // Fetch original diagram
    const { data: diagram } = await supabase
      .from("diagrams")
      .select("canvas_data")
      .eq("project_id", data.projectId)
      .order("updated_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    const newName = `${original.name} (cópia)`;

    // Create duplicate project
    const { data: row, error } = await supabase
      .from("projects")
      .insert({
        name: newName,
        description: original.description,
        status: "active",
        created_by: userId,
        tenant_id,
        metadata: original.metadata,
      })
      .select("id, name")
      .single();
    if (error) throw dbError("duplicateProject", error);

    // Copy diagram snapshot
    const { error: diagramError } = await supabase.from("diagrams").insert({
      project_id: row.id,
      name: "main",
      version: 1,
      canvas_data: (diagram?.canvas_data ?? EMPTY_SNAPSHOT) as unknown as Json,
    });
    if (diagramError) {
      await supabase.from("projects").delete().eq("id", row.id);
      throw dbError("Falha ao duplicar diagrama do projeto", diagramError);
    }

    return { id: row.id, name: row.name };
  });

export const archiveProject = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(z.object({ projectId: z.guid() }))
  .handler(async ({ data, context }) => {
    const authCtx = context as unknown as AuthContext;
    const { supabase } = authCtx;
    const { error } = await supabase
      .from("projects")
      .update({ status: "archived", updated_at: new Date().toISOString() })
      .eq("id", data.projectId);
    if (error) throw dbError("archiveProject", error);
    return { ok: true };
  });

// Tabelas filhas com coluna project_id e cobertura de DELETE para owner/admin
// do tenant (ver policies no baseline + migration 20261012110000).
// tag_samples (telemetria, sem policy de DELETE p/ cliente) e comments
// (só próprios) ficam de fora — limpeza via rotina de expurgo com service role.
const PROJECT_CHILD_TABLES = [
  "diagrams",
  "project_versions",
  "project_bom_items",
  "alarm_configs",
  "alarm_history",
  "simulations",
  "simulation_tags",
  "trend_configs",
  "calculations",
  "files",
  "function_block_instances",
] as const;

type ProjectChildTable = (typeof PROJECT_CHILD_TABLES)[number];

async function deleteProjectChildren(
  supabase: AuthContext["supabase"],
  projectId: string,
): Promise<void> {
  for (const table of PROJECT_CHILD_TABLES) {
    const { error } = await supabase.from(table).delete().eq("project_id", projectId);
    if (error) throw dbError(`delete_${table}_failed`, error);
  }
}

export const deleteProject = createServerFn({ method: "POST" })
  .middleware([requireActiveSession])
  .inputValidator(z.object({ projectId: z.guid() }))
  .handler(async ({ data, context }) => {
    const authCtx = context as unknown as AuthContext;
    const { supabase, userId } = authCtx;

    // Gate de papel ANTES de qualquer mutação: só owner/admin do tenant do
    // projeto. Sem isso, um engineer apagava diagrams/versions e falhava no
    // DELETE de projects (policy admin-only) — corrupção parcial.
    const { data: project, error: projErr } = await supabase
      .from("projects")
      .select("id, tenant_id")
      .eq("id", data.projectId)
      .maybeSingle();
    if (projErr) throw dbError("deleteProject", projErr);
    if (!project?.tenant_id) throw new Error("project_not_found_or_forbidden");

    const { data: membership, error: memberErr } = await supabase
      .from("tenant_memberships")
      .select("role")
      .eq("tenant_id", project.tenant_id)
      .eq("user_id", userId)
      .maybeSingle();
    if (memberErr) throw dbError("deleteProject", memberErr);
    if (membership?.role !== "owner" && membership?.role !== "admin") {
      throw new Error("forbidden: owner/admin required");
    }

    await deleteProjectChildren(supabase, data.projectId);

    const { error } = await supabase.from("projects").delete().eq("id", data.projectId);
    if (error) throw dbError("deleteProject", error);
    return { ok: true };
  });

export const listProjectVersions = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(z.object({ projectId: z.guid() }))
  .handler(async ({ data, context }) => {
    const authCtx = context as unknown as AuthContext;
    const { supabase } = authCtx;
    const { data: rows, error } = await supabase
      .from("project_versions")
      .select("id, version_number, created_at, created_by")
      .eq("project_id", data.projectId)
      .order("version_number", { ascending: false })
      .limit(50);
    if (error) throw dbError("listProjectVersions", error);
    return { versions: rows ?? [] };
  });

export const restoreProjectVersion = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(z.object({ projectId: z.guid(), versionId: z.guid() }))
  .handler(async ({ data, context }) => {
    const authCtx = context as unknown as AuthContext;
    const { supabase } = authCtx;
    // Fetch the snapshot from the version record
    const { data: ver, error: verErr } = await supabase
      .from("project_versions")
      .select("snapshot, version_number")
      .eq("id", data.versionId)
      .eq("project_id", data.projectId)
      .maybeSingle();
    if (verErr) throw dbError("restoreProjectVersion", verErr);
    if (!ver) throw new Error("Versão não encontrada.");

    // Só restaura snapshot COMPLETO e válido: versões antigas gravadas em outro
    // formato ({nodes, edges}) deixariam o canvas vazio ao carregar.
    const parsed = SnapshotSchema.safeParse(ver.snapshot);
    if (!parsed.success) {
      throw new Error(
        `A versão v${ver.version_number} foi gravada em formato antigo e não contém o projeto completo — não pode ser restaurada.`,
      );
    }
    await saveProjectRecord(authCtx, {
      projectId: data.projectId,
      snapshot: parsed.data,
      force: true,
    });
    return { ok: true, restoredVersion: ver.version_number };
  });

export const ProjectPackageSchema = z.object({
  format: z.literal("eletricai-package"),
  formatVersion: z.literal(1),
  exportedAt: z.string(),
  project: z.object({
    name: z.string().min(1).max(200),
    description: z.string().max(2000).nullable().optional(),
    client: z.string().max(200).nullable().optional(),
  }),
  snapshot: SnapshotSchema,
});

export type ProjectPackage = z.infer<typeof ProjectPackageSchema>;

export async function exportProjectPackageData(
  supabase: SupabaseClient<Database>,
  projectId: string,
): Promise<ProjectPackage> {
  const { data: project, error: pErr } = await supabase
    .from("projects")
    .select("id, name, description, metadata")
    .eq("id", projectId)
    .maybeSingle();
  if (pErr) throw dbError("exportProjectPackageData", pErr);
  if (!project) throw new Error("Projeto não encontrado");

  const { data: diagram } = await supabase
    .from("diagrams")
    .select("canvas_data")
    .eq("project_id", projectId)
    .order("updated_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  const read = readStoredSnapshot(diagram?.canvas_data);
  // Exportar um pacote vazio no lugar de um projeto ilegível faria o usuário
  // acreditar que tem um backup (F-1): recusa com mensagem clara.
  if (read.status === "invalid") {
    throw new Error(
      "SNAPSHOT_UNREADABLE: O projeto salvo não pôde ser lido; o pacote não foi gerado para não produzir uma cópia vazia.",
    );
  }
  const metadata = project.metadata as Record<string, unknown> | null;

  return {
    format: "eletricai-package",
    formatVersion: 1,
    exportedAt: new Date().toISOString(),
    project: {
      name: project.name,
      description: project.description,
      client: (metadata?.client as string | null) ?? null,
    },
    snapshot: read.snapshot,
  };
}

export async function importProjectPackageData(
  authCtx: Pick<AuthContext, "supabase" | "userId" | "claims">,
  input: { packageData: unknown; customName?: string },
): Promise<{ id: string; name: string; client: string | null }> {
  const { supabase } = authCtx;
  const parsed = ProjectPackageSchema.safeParse(input.packageData);
  if (!parsed.success) {
    throw new Error(`Pacote inválido: ${parsed.error.issues.map((e) => e.message).join(", ")}`);
  }

  const pkg = parsed.data;
  const name = input.customName ?? `${pkg.project.name} (Importado)`;
  const created = await createProjectRecord(authCtx, {
    name,
    description: pkg.project.description ?? undefined,
    client: pkg.project.client ?? undefined,
  });

  const { error: dErr } = await supabase
    .from("diagrams")
    .update({
      canvas_data: pkg.snapshot as unknown as Json,
      updated_at: new Date().toISOString(),
    })
    .eq("project_id", created.id);

  if (dErr) {
    throw dbError("Falha ao carregar conteúdo do projeto importado", dErr);
  }

  return {
    id: created.id,
    name: created.name,
    client: created.client,
  };
}

export const exportProjectPackage = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(z.object({ projectId: z.guid() }))
  .handler(async ({ data, context }) => {
    const authCtx = context as unknown as AuthContext;
    return exportProjectPackageData(authCtx.supabase, data.projectId);
  });

export const importProjectPackage = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(
    z.object({
      packageData: z.unknown(),
      customName: z.string().min(1).max(200).optional(),
    }),
  )
  .handler(async ({ data, context }) => {
    const authCtx = context as unknown as AuthContext;
    return importProjectPackageData(authCtx, {
      packageData: data.packageData,
      customName: data.customName,
    });
  });
