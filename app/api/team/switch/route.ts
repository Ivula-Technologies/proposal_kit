import { NextResponse } from "next/server";

import { createClient, createServiceClient } from "@/lib/supabase/server";
import { setWorkspaceCookie } from "@/lib/team-cookie";
import { roleIn } from "@/lib/workspace";
import { isUuid } from "@/lib/validate";

// Switches the workspace shown on this device, if the person belongs to it.
export async function POST(request: Request) {
  const {
    data: { user },
  } = await (await createClient()).auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const body = await request.json().catch(() => ({}));
  const workspaceId = body?.workspaceId;
  if (!isUuid(workspaceId) || !(await roleIn(createServiceClient(), user.id, workspaceId))) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  return setWorkspaceCookie(NextResponse.json({ ok: true }), workspaceId);
}
