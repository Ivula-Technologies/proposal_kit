import { createHash, randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import type { SupabaseClient } from "@supabase/supabase-js";

// Workspaces are the tenants. A workspace's id is its owner's profile id,
// so plan, trial, billing and payouts live on the owner's profile and an
// account with no teammates is simply a one-person workspace.
// Every query for tenant data filters on workspace_id, and the database
// enforces the same rule with RLS (supabase/schema.sql).

export type WorkspaceRole = "owner" | "admin" | "member";

export interface Membership {
  workspaceId: string;
  role: WorkspaceRole;
}

export interface WorkspaceSummary extends Membership {
  name: string;
}

export const WORKSPACE_COOKIE = "pk_workspace";
export const INVITE_DAYS = 14;

const ROLES = new Set<WorkspaceRole>(["owner", "admin", "member"]);

export function isRole(value: unknown): value is WorkspaceRole {
  return typeof value === "string" && ROLES.has(value as WorkspaceRole);
}

/** Owners and admins invite and remove people; only the owner handles money. */
export function canManageTeam(role: WorkspaceRole) {
  return role === "owner" || role === "admin";
}

/**
 * Every workspace the person belongs to, newest team first. Their own
 * workspace is always included, even before its owner row exists.
 */
export async function listMemberships(
  service: SupabaseClient,
  userId: string
): Promise<Membership[]> {
  const { data } = await service
    .from("workspace_members")
    .select("workspace_id, role")
    .eq("user_id", userId)
    .order("created_at", { ascending: false });
  const rows: Membership[] = (data ?? [])
    .filter((row) => isRole(row.role))
    .map((row) => ({ workspaceId: row.workspace_id as string, role: row.role as WorkspaceRole }));
  if (!rows.some((row) => row.workspaceId === userId)) {
    rows.push({ workspaceId: userId, role: "owner" });
  }
  return rows;
}

/**
 * The workspace to show: the one chosen in the switcher if the person still
 * belongs to it, otherwise the team they most recently joined, otherwise
 * their own.
 */
export function pickWorkspace(
  memberships: Membership[],
  chosen: string | null | undefined,
  userId: string
): Membership {
  const picked = chosen ? memberships.find((m) => m.workspaceId === chosen) : undefined;
  if (picked) return picked;
  const team = memberships.find((m) => m.workspaceId !== userId);
  return team ?? memberships.find((m) => m.workspaceId === userId) ?? { workspaceId: userId, role: "owner" };
}

export async function activeWorkspace(service: SupabaseClient, userId: string) {
  const memberships = await listMemberships(service, userId);
  const chosen = (await cookies()).get(WORKSPACE_COOKIE)?.value;
  return { ...pickWorkspace(memberships, chosen, userId), memberships };
}

/** The person's role in one workspace, or null when they don't belong to it. */
export async function roleIn(
  service: SupabaseClient,
  userId: string,
  workspaceId: string | null | undefined
): Promise<WorkspaceRole | null> {
  if (!workspaceId) return null;
  const memberships = await listMemberships(service, userId);
  return memberships.find((m) => m.workspaceId === workspaceId)?.role ?? null;
}

/** Workspace ids the person can read and change proposals in. */
export async function memberWorkspaceIds(service: SupabaseClient, userId: string) {
  return (await listMemberships(service, userId)).map((m) => m.workspaceId);
}

export function workspaceName(
  profile: { business_name?: string | null; full_name?: string | null; email?: string | null } | null | undefined
) {
  return profile?.business_name || profile?.full_name || profile?.email || "Workspace";
}

/** Names for the switcher, from each owner's business name. */
export async function describeWorkspaces(
  service: SupabaseClient,
  memberships: Membership[],
  userId: string
): Promise<WorkspaceSummary[]> {
  const { data } = await service
    .from("profiles")
    .select("id, business_name, full_name, email")
    .in("id", memberships.map((m) => m.workspaceId));
  const byId = new Map((data ?? []).map((p) => [p.id as string, p]));
  return memberships.map((m) => ({
    ...m,
    name: m.workspaceId === userId && !byId.get(m.workspaceId)?.business_name
      ? "My workspace"
      : workspaceName(byId.get(m.workspaceId)),
  }));
}

/**
 * Who hears about a proposal (opened, signed, deposit paid): the teammate
 * who wrote it while they're still in the workspace, otherwise the owner.
 */
export async function proposalContact(
  service: SupabaseClient,
  proposal: { user_id: string | null; workspace_id: string }
): Promise<string | null> {
  let userId = proposal.workspace_id;
  if (proposal.user_id && proposal.user_id !== proposal.workspace_id) {
    const { data } = await service
      .from("workspace_members")
      .select("user_id")
      .eq("workspace_id", proposal.workspace_id)
      .eq("user_id", proposal.user_id)
      .maybeSingle();
    if (data) userId = proposal.user_id;
  }
  const { data: profile } = await service
    .from("profiles")
    .select("email")
    .eq("id", userId)
    .maybeSingle();
  return profile?.email ?? null;
}

// ── invites ──────────────────────────────────────────────────────────

export function newInviteToken() {
  return randomBytes(24).toString("base64url");
}

export function hashInviteToken(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

export function isInviteToken(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_-]{32}$/.test(value);
}

export type InviteProblem = "expired" | "used" | "wrong_email" | null;

export function inviteProblem(
  invite: { email: string; expires_at: string; accepted_at: string | null },
  userEmail: string | null | undefined,
  now = Date.now()
): InviteProblem {
  if (invite.accepted_at) return "used";
  if (new Date(invite.expires_at).getTime() <= now) return "expired";
  if (!userEmail || invite.email.toLowerCase() !== userEmail.toLowerCase()) return "wrong_email";
  return null;
}

export interface TeamMember {
  userId: string;
  role: WorkspaceRole;
  email: string | null;
  name: string | null;
}

/** Everyone in a workspace, owner first. */
export async function listTeam(service: SupabaseClient, workspaceId: string): Promise<TeamMember[]> {
  const { data: rows } = await service
    .from("workspace_members")
    .select("user_id, role, created_at")
    .eq("workspace_id", workspaceId)
    .order("created_at", { ascending: true });
  const ids = (rows ?? []).map((r) => r.user_id as string);
  if (!ids.length) return [];
  const { data: profiles } = await service
    .from("profiles")
    .select("id, email, full_name")
    .in("id", ids);
  const byId = new Map((profiles ?? []).map((p) => [p.id as string, p]));
  const order: Record<WorkspaceRole, number> = { owner: 0, admin: 1, member: 2 };
  return (rows ?? [])
    .filter((r) => isRole(r.role))
    .map((r) => ({
      userId: r.user_id as string,
      role: r.role as WorkspaceRole,
      email: (byId.get(r.user_id)?.email as string | null) ?? null,
      name: (byId.get(r.user_id)?.full_name as string | null) ?? null,
    }))
    .sort((a, b) => order[a.role] - order[b.role]);
}
