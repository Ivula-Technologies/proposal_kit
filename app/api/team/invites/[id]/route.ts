import { NextResponse } from "next/server";

import { createClient, createServiceClient } from "@/lib/supabase/server";
import { activeWorkspace, canManageTeam } from "@/lib/workspace";
import { isUuid } from "@/lib/validate";

// Cancels an open invite in the workspace being shown.
export async function DELETE(
  _request: Request,
  props: { params: Promise<{ id: string }> }
) {
  const { id } = await props.params;
  const {
    data: { user },
  } = await (await createClient()).auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!isUuid(id)) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  const service = createServiceClient();
  const { workspaceId, role } = await activeWorkspace(service, user.id);
  if (!canManageTeam(role)) {
    return NextResponse.json({ error: "Only the owner or an admin can do that" }, { status: 403 });
  }
  const { data } = await service
    .from("workspace_invites")
    .delete()
    .eq("id", id)
    .eq("workspace_id", workspaceId)
    .is("accepted_at", null)
    .select("id");
  if (!data?.length) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  return NextResponse.json({ ok: true });
}
