import { NextResponse } from "next/server";

import { createClient, createServiceClient } from "@/lib/supabase/server";
import { appUrl, loadEntitlement } from "@/lib/billing";
import { sendPlainEmail } from "@/lib/resend";
import { rateLimit } from "@/lib/rate-limit";
import { reportError } from "@/lib/ops";
import { isEmail } from "@/lib/validate";
import {
  activeWorkspace,
  canManageTeam,
  hashInviteToken,
  INVITE_DAYS,
  listTeam,
  newInviteToken,
  workspaceName,
} from "@/lib/workspace";

// Invites someone by email into the workspace being shown. Owners and
// admins only, within the plan's seats (people plus open invites).
export async function POST(request: Request) {
  const {
    data: { user },
  } = await (await createClient()).auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!rateLimit(`invite:${user.id}`, 20, 60 * 60_000)) {
    return NextResponse.json({ error: "Too many invites. Try again later." }, { status: 429 });
  }

  const body = await request.json().catch(() => ({}));
  const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
  const role = body?.role === "admin" ? "admin" : "member";
  if (!isEmail(email)) {
    return NextResponse.json({ error: "Enter a valid email" }, { status: 400 });
  }

  const service = createServiceClient();
  const { workspaceId, role: myRole } = await activeWorkspace(service, user.id);
  if (!canManageTeam(myRole)) {
    return NextResponse.json({ error: "Only the owner or an admin can invite people" }, { status: 403 });
  }
  if (role === "admin" && myRole !== "owner") {
    return NextResponse.json({ error: "Only the owner can add admins" }, { status: 403 });
  }

  const { profile, entitlement } = await loadEntitlement(service, workspaceId);

  const [members, { data: openInvites }] = await Promise.all([
    listTeam(service, workspaceId),
    service
      .from("workspace_invites")
      .select("id, email")
      .eq("workspace_id", workspaceId)
      .is("accepted_at", null)
      .gt("expires_at", new Date().toISOString()),
  ]);
  if (members.some((m) => m.email?.toLowerCase() === email)) {
    return NextResponse.json({ error: "They're already on your team" }, { status: 409 });
  }
  const otherInvites = (openInvites ?? []).filter((i) => i.email.toLowerCase() !== email);
  if (Math.max(members.length, 1) + otherInvites.length + 1 > entitlement.seats) {
    return NextResponse.json(
      {
        error:
          entitlement.seats <= 1
            ? "Your plan is for one person. Pro adds up to 5 people."
            : `Your plan has room for ${entitlement.seats} people, invites included.`,
        code: "seats_full",
      },
      { status: 403 }
    );
  }

  // A fresh invite replaces any earlier one to the same address.
  await service
    .from("workspace_invites")
    .delete()
    .eq("workspace_id", workspaceId)
    .ilike("email", email)
    .is("accepted_at", null);

  const token = newInviteToken();
  const { data: invite, error } = await service
    .from("workspace_invites")
    .insert({
      workspace_id: workspaceId,
      email,
      role,
      token_hash: hashInviteToken(token),
      invited_by: user.id,
      expires_at: new Date(Date.now() + INVITE_DAYS * 86_400_000).toISOString(),
    })
    .select("id, email, role, expires_at")
    .single();
  if (error || !invite) {
    await reportError("team", error, "Invite insert failed");
    return NextResponse.json({ error: "Something went wrong. Please try again." }, { status: 500 });
  }

  const link = `${appUrl(request)}/api/team/join?token=${token}`;
  const team = workspaceName(profile);
  let emailed = false;
  try {
    emailed = !!(await sendPlainEmail({
      to: email,
      subject: `Join ${team} on ProposalKit`,
      text: [
        "Hi,",
        "",
        `${user.email ?? "A teammate"} invited you to work on proposals with ${team} on ProposalKit.`,
        "",
        `Open this link and sign in with ${email} to join (it works for ${INVITE_DAYS} days):`,
        link,
        "",
        "ProposalKit",
      ].join("\n"),
      replyTo: user.email ?? null,
    }));
  } catch (err) {
    await reportError("team", err, "Invite email failed");
  }

  // The link is returned too, so it can be shared by hand when email isn't set up.
  return NextResponse.json({ invite, link, emailed }, { status: 201 });
}
