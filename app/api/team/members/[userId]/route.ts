import { NextResponse } from "next/server";

import { createClient, createServiceClient } from "@/lib/supabase/server";
import { setWorkspaceCookie } from "@/lib/team-cookie";
import { activeWorkspace, type WorkspaceRole } from "@/lib/workspace";
import { isUuid } from "@/lib/validate";

async function context(props: { params: Promise<{ userId: string }> }) {
  const { userId } = await props.params;
  const {
    data: { user },
  } = await (await createClient()).auth.getUser();
  if (!user) return { error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  if (!isUuid(userId)) return { error: NextResponse.json({ error: "Not found" }, { status: 404 }) };
  const service = createServiceClient();
  const { workspaceId, role } = await activeWorkspace(service, user.id);
  const { data: target } = await service
    .from("workspace_members")
    .select("user_id, role")
    .eq("workspace_id", workspaceId)
    .eq("user_id", userId)
    .maybeSingle();
  if (!target) return { error: NextResponse.json({ error: "Not found" }, { status: 404 }) };
  return {
    service,
    me: user.id,
    workspaceId,
    myRole: role,
    target: target as { user_id: string; role: WorkspaceRole },
  };
}

// Owner changes someone between admin and member.
export async function PATCH(
  request: Request,
  props: { params: Promise<{ userId: string }> }
) {
  const ctx = await context(props);
  if ("error" in ctx) return ctx.error;
  const body = await request.json().catch(() => ({}));
  const role = body?.role;
  if (role !== "admin" && role !== "member") {
    return NextResponse.json({ error: "Invalid role" }, { status: 400 });
  }
  if (ctx.myRole !== "owner" || ctx.target.role === "owner") {
    return NextResponse.json({ error: "Only the owner can change roles" }, { status: 403 });
  }
  const { error } = await ctx.service
    .from("workspace_members")
    .update({ role })
    .eq("workspace_id", ctx.workspaceId)
    .eq("user_id", ctx.target.user_id);
  if (error) {
    return NextResponse.json({ error: "Something went wrong. Please try again." }, { status: 500 });
  }
  return NextResponse.json({ ok: true });
}

// Removes someone from the workspace, or lets a teammate leave it. Their
// proposals stay with the workspace. The owner can't be removed.
export async function DELETE(
  _request: Request,
  props: { params: Promise<{ userId: string }> }
) {
  const ctx = await context(props);
  if ("error" in ctx) return ctx.error;
  const leaving = ctx.target.user_id === ctx.me;
  if (ctx.target.role === "owner") {
    return NextResponse.json({ error: "The owner can't leave their own workspace" }, { status: 403 });
  }
  const allowed =
    leaving ||
    ctx.myRole === "owner" ||
    (ctx.myRole === "admin" && ctx.target.role === "member");
  if (!allowed) {
    return NextResponse.json({ error: "You can't remove this person" }, { status: 403 });
  }
  const { error } = await ctx.service
    .from("workspace_members")
    .delete()
    .eq("workspace_id", ctx.workspaceId)
    .eq("user_id", ctx.target.user_id);
  if (error) {
    return NextResponse.json({ error: "Something went wrong. Please try again." }, { status: 500 });
  }
  const response = NextResponse.json({ ok: true, left: leaving });
  // Someone who leaves goes back to their own workspace.
  return leaving ? setWorkspaceCookie(response, ctx.me) : response;
}
