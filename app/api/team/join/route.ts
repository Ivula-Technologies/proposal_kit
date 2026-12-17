import { NextResponse } from "next/server";

import { createClient, createServiceClient } from "@/lib/supabase/server";
import { appUrl, loadEntitlement } from "@/lib/billing";
import { setWorkspaceCookie } from "@/lib/team-cookie";
import { hashInviteToken, inviteProblem, isInviteToken, roleIn } from "@/lib/workspace";
import { reportError } from "@/lib/ops";

// The link in an invite email. Signs the person in first if needed, checks
// the invite is theirs, adds them to the team and opens its dashboard.
export async function GET(request: Request) {
  const base = appUrl(request);
  const token = new URL(request.url).searchParams.get("token");
  if (!isInviteToken(token)) {
    return NextResponse.redirect(`${base}/settings?team=invalid#team`, 303);
  }

  const {
    data: { user },
  } = await (await createClient()).auth.getUser();
  if (!user) {
    const next = `/api/team/join?token=${token}`;
    return NextResponse.redirect(`${base}/login?next=${encodeURIComponent(next)}`, 303);
  }

  const service = createServiceClient();
  const { data: invite } = await service
    .from("workspace_invites")
    .select("id, workspace_id, email, role, expires_at, accepted_at")
    .eq("token_hash", hashInviteToken(token))
    .maybeSingle();
  if (!invite) {
    return NextResponse.redirect(`${base}/settings?team=invalid#team`, 303);
  }

  // Already in (e.g. the link was opened twice): just open the team.
  if (await roleIn(service, user.id, invite.workspace_id)) {
    return setWorkspaceCookie(NextResponse.redirect(`${base}/dashboard`, 303), invite.workspace_id);
  }

  const problem = inviteProblem(invite, user.email);
  if (problem) {
    return NextResponse.redirect(`${base}/settings?team=${problem}#team`, 303);
  }

  // Claim the invite first so a double click can't use it twice.
  const { data: claimed } = await service
    .from("workspace_invites")
    .update({ accepted_at: new Date().toISOString() })
    .eq("id", invite.id)
    .is("accepted_at", null)
    .select("id");
  if (!claimed?.length) {
    return NextResponse.redirect(`${base}/settings?team=used#team`, 303);
  }

  // The seat check and the insert happen in one locked database call, so
  // two people accepting at once can't both take the last place.
  const { entitlement } = await loadEntitlement(service, invite.workspace_id);
  const { data: result, error } = await service.rpc("join_workspace", {
    ws: invite.workspace_id,
    member: user.id,
    member_role: invite.role,
    seat_limit: entitlement.seats,
  });
  if (error || result === "full") {
    // Give the invite back so it still works once a place frees up.
    await service.from("workspace_invites").update({ accepted_at: null }).eq("id", invite.id);
    if (error) {
      await reportError("team", error, "Joining a workspace failed");
      return NextResponse.redirect(`${base}/settings?team=error#team`, 303);
    }
    return NextResponse.redirect(`${base}/settings?team=full#team`, 303);
  }

  return setWorkspaceCookie(NextResponse.redirect(`${base}/dashboard?joined=1`, 303), invite.workspace_id);
}
