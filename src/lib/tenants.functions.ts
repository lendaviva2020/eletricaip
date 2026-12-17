// Multi-tenant server functions: list/switch tenants, manage members and invites.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth, requireActiveSession } from "@/integrations/supabase/auth-middleware";
import type { Database } from "@/integrations/supabase/types";
import { getPlan } from "@/lib/plans";
import { dbError } from "@/lib/security/db-error";

/** Validade do convite de equipe (7 dias). */
const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export type TenantSummary = {
  id: string;
  name: string;
  slug: string;
  plan: string;
  role: string;
  isActive: boolean;
};

export type MemberSummary = {
  user_id: string;
  role: string;
  full_name: string | null;
  accepted_at: string | null;
  created_at: string;
};

export type InviteSummary = {
  id: string;
  email: string;
  role: string;
  token: string;
  created_at: string;
  expires_at: string;
  accepted_at: string | null;
};

export const listMyTenants = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<TenantSummary[]> => {
    const { supabase, userId } = context;
    const { data: profile } = await supabase
      .from("profiles")
      .select("tenant_id")
      .eq("id", userId)
      .maybeSingle();
    const activeId = profile?.tenant_id;

    const { data: memberships, error } = await supabase
      .from("tenant_memberships")
      .select("role, tenant_id, tenants(id, name, slug, plan)")
      .eq("user_id", userId);
    if (error) throw dbError("listMyTenants", error);
    return (
      (memberships ?? []) as Array<{
        role: string;
        tenant_id: string;
        tenants: { id: string; name: string; slug: string; plan: string } | null;
      }>
    )
      .filter((m) => m.tenants)
      .map((m) => ({
        id: m.tenants!.id,
        name: m.tenants!.name,
        slug: m.tenants!.slug,
        plan: m.tenants!.plan,
        role: m.role,
        isActive: m.tenants!.id === activeId,
      }));
  });

export const switchActiveTenant = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ tenantId: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    // Membership check (RLS would also block but we want a clean error).
    const { data: membership } = await supabase
      .from("tenant_memberships")
      .select("role")
      .eq("user_id", userId)
      .eq("tenant_id", data.tenantId)
      .maybeSingle();
    if (!membership) throw new Error("Você não é membro deste workspace.");

    const { error } = await supabase
      .from("profiles")
      .update({ tenant_id: data.tenantId })
      .eq("id", userId);
    if (error) throw dbError("switchActiveTenant", error);
    return { ok: true as const, tenantId: data.tenantId };
  });

export const listTenantMembers = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<MemberSummary[]> => {
    const { supabase, userId } = context;
    const { data: profile } = await supabase
      .from("profiles")
      .select("tenant_id")
      .eq("id", userId)
      .maybeSingle();
    const tenantId = profile?.tenant_id;
    if (!tenantId) return [];

    const { data, error } = await supabase
      .from("tenant_memberships")
      .select("user_id, role, accepted_at, created_at")
      .eq("tenant_id", tenantId)
      .order("created_at", { ascending: true });
    if (error) throw dbError("listTenantMembers", error);
    const rows = (data ?? []) as Array<{
      user_id: string;
      role: string;
      accepted_at: string | null;
      created_at: string;
    }>;
    if (rows.length === 0) return [];
    const ids = rows.map((r) => r.user_id);
    const { data: profs } = await supabase.from("profiles").select("id, full_name").in("id", ids);
    const nameById = new Map(
      ((profs ?? []) as Array<{ id: string; full_name: string | null }>).map((p) => [
        p.id,
        p.full_name,
      ]),
    );
    return rows.map((r) => ({
      user_id: r.user_id,
      role: r.role,
      accepted_at: r.accepted_at,
      created_at: r.created_at,
      full_name: nameById.get(r.user_id) ?? null,
    }));
  });

export const listTenantInvites = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<InviteSummary[]> => {
    const { supabase, userId } = context;
    const { data: profile } = await supabase
      .from("profiles")
      .select("tenant_id")
      .eq("id", userId)
      .maybeSingle();
    const tenantId = profile?.tenant_id;
    if (!tenantId) return [];
    const { data, error } = await supabase
      .from("invites")
      .select("id, email, role, token, created_at, expires_at, accepted_at")
      .eq("tenant_id", tenantId)
      .order("created_at", { ascending: false });
    if (error) throw dbError("listTenantInvites", error);
    return (data ?? []) as InviteSummary[];
  });

/**
 * Usuários do plano: membros + convites pendentes não podem passar de
 * plan_limits.max_users (-1 = ilimitado). O banco tem a mesma trava num
 * trigger de tenant_memberships (migration 20261116150000).
 */
async function assertSeatAvailable(
  supabase: import("@supabase/supabase-js").SupabaseClient<Database>,
  tenantId: string,
): Promise<void> {
  const { data: tenant } = await supabase
    .from("tenants")
    .select("plan")
    .eq("id", tenantId)
    .maybeSingle();
  const plan = tenant?.plan ?? "free";
  const { data: limits } = await supabase
    .from("plan_limits")
    .select("max_users")
    .eq("plan", plan)
    .maybeSingle();
  const max = limits?.max_users ?? getPlan(plan).maxUsers;
  if (max < 0) return;
  const nowIso = new Date().toISOString();
  const [{ count: members }, { count: pending }] = await Promise.all([
    supabase
      .from("tenant_memberships")
      .select("user_id", { count: "exact", head: true })
      .eq("tenant_id", tenantId),
    supabase
      .from("invites")
      .select("id", { count: "exact", head: true })
      .eq("tenant_id", tenantId)
      .is("accepted_at", null)
      .gt("expires_at", nowIso),
  ]);
  const used = (members ?? 0) + (pending ?? 0);
  if (used >= max) {
    throw new Response(
      `Limite de ${max} usuário(s) do plano ${getPlan(plan).name} atingido (${members ?? 0} membro(s) + ${pending ?? 0} convite(s) pendente(s)). Faça upgrade em Faturamento.`,
      { status: 402 },
    );
  }
}

export const createInvite = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) =>
    z
      .object({
        email: z.string().email().max(255),
        role: z.enum(["admin", "engineer", "operator", "viewer"]),
        invitedName: z.string().trim().min(1).max(120).optional(),
        invitedSector: z.string().trim().min(1).max(60).optional(),
      })
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const tenantId = await requireTenantAdmin(supabase, userId);
    await assertSeatAvailable(supabase, tenantId);

    // token e expires_at são NOT NULL sem default no banco (a tipagem estrita
    // revelou a ausência): sem gerá-los aqui, o convite falhava no INSERT.
    // Token aleatório (64 hex), lido de volta para montar o link do convite.
    const token = crypto.randomUUID().replace(/-/g, "") + crypto.randomUUID().replace(/-/g, "");
    const expiresAt = new Date(Date.now() + INVITE_TTL_MS).toISOString();

    const { data: invite, error } = await supabase
      .from("invites")
      .insert({
        tenant_id: tenantId,
        email: data.email.toLowerCase(),
        role: data.role,
        invited_name: data.invitedName ?? null,
        invited_sector: data.invitedSector ?? null,
        token,
        expires_at: expiresAt,
      })
      .select("id, token, expires_at")
      .single();
    if (error) throw dbError("createInvite", error);
    return invite;
  });

export const revokeInvite = createServerFn({ method: "POST" })
  .middleware([requireActiveSession])
  .inputValidator((input) => z.object({ inviteId: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const tenantId = await requireTenantAdmin(supabase, userId);
    const { error } = await supabase
      .from("invites")
      .delete()
      .eq("id", data.inviteId)
      .eq("tenant_id", tenantId);
    if (error) throw dbError("revokeInvite", error);
    return { ok: true as const };
  });

export const removeMember = createServerFn({ method: "POST" })
  .middleware([requireActiveSession])
  .inputValidator((input) => z.object({ userId: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    if (data.userId === userId) throw new Error("Você não pode remover a si mesmo.");
    const tenantId = await requireTenantAdmin(supabase, userId);
    const { error } = await supabase
      .from("tenant_memberships")
      .delete()
      .eq("tenant_id", tenantId)
      .eq("user_id", data.userId);
    if (error) throw dbError("removeMember", error);
    return { ok: true as const };
  });

export const updateMemberRole = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) =>
    z
      .object({
        userId: z.string().uuid(),
        role: z.enum(["admin", "engineer", "operator", "viewer"]),
      })
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const tenantId = await requireTenantAdmin(supabase, userId);
    const { error } = await supabase
      .from("tenant_memberships")
      .update({ role: data.role })
      .eq("tenant_id", tenantId)
      .eq("user_id", data.userId);
    if (error) throw dbError("updateMemberRole", error);
    return { ok: true as const };
  });

/**
 * Resolve o tenant ativo do usuário a partir de `profiles.tenant_id` e
 * confirma que ele tem papel `admin`/`owner` em `tenant_memberships` para
 * esse tenant. Fonte de verdade do RBAC = `tenant_memberships`, nunca
 * `profiles.role` (que pode divergir).
 */
async function requireTenantAdmin(supabase: any, userId: string): Promise<string> {
  const { data: profile } = await supabase
    .from("profiles")
    .select("tenant_id")
    .eq("id", userId)
    .maybeSingle();
  const tenantId = profile?.tenant_id as string | undefined;
  if (!tenantId) throw new Error("Workspace não encontrado.");

  const { data: membership } = await supabase
    .from("tenant_memberships")
    .select("role")
    .eq("user_id", userId)
    .eq("tenant_id", tenantId)
    .maybeSingle();

  const role = membership?.role as string | undefined;
  if (!role || !["owner", "admin"].includes(role)) {
    throw new Error("Apenas administradores do workspace podem executar esta ação.");
  }
  return tenantId;
}

export const acceptInviteByToken = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ token: z.string().min(8).max(128) }).parse(input))
  .handler(async ({ data, context }) => {
    const { supabase, userId, claims } = context;
    const email = String(claims.email ?? "").toLowerCase();
    if (!email) throw new Error("user_not_found");

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const { data: invite, error: inviteError } = await supabaseAdmin
      .from("invites")
      .select("id, tenant_id, email, role, accepted_at, expires_at")
      .eq("token", data.token)
      .is("accepted_at", null)
      .gt("expires_at", new Date().toISOString())
      .maybeSingle();
    if (inviteError) throw dbError("acceptInviteByToken", inviteError);
    if (!invite) throw new Error("invalid_or_expired_invite");
    if (invite.email.toLowerCase() !== email) throw new Error("email_mismatch");

    const { error: membershipError } = await supabaseAdmin.from("tenant_memberships").upsert(
      {
        tenant_id: invite.tenant_id,
        user_id: userId,
        role: invite.role,
        accepted_at: new Date().toISOString(),
      },
      { onConflict: "tenant_id,user_id" },
    );
    if (membershipError) throw dbError("acceptInviteByToken", membershipError);

    const acceptedAt = new Date().toISOString();
    const { error: updateInviteError } = await supabaseAdmin
      .from("invites")
      .update({ accepted_at: acceptedAt })
      .eq("id", invite.id);
    if (updateInviteError) throw dbError("acceptInviteByToken", updateInviteError);

    const r = { tenant_id: invite.tenant_id, role: invite.role };
    if (r.tenant_id) {
      await supabase.from("profiles").update({ tenant_id: r.tenant_id }).eq("id", userId);
    }
    return r;
  });
