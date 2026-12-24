import { NextResponse } from "next/server";

import { createClient, createServiceClient } from "@/lib/supabase/server";
import { loadEntitlement, UPGRADE_REQUIRED } from "@/lib/billing";
import { builtInTemplate } from "@/lib/templates";
import { isUuid } from "@/lib/validate";
import { reportError } from "@/lib/ops";
import { activeWorkspace } from "@/lib/workspace";

export async function GET() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { workspaceId } = await activeWorkspace(createServiceClient(), user.id);
  // RLS also limits this to workspaces the person belongs to.
  const { data, error } = await supabase
    .from("proposals")
    .select("*")
    .eq("workspace_id", workspaceId)
    .order("created_at", { ascending: false });

  if (error) {
    await reportError("proposals", error, "Proposal query failed");
    return NextResponse.json({ error: "Something went wrong. Please try again." }, { status: 500 });
  }

  return NextResponse.json({ proposals: data });
}

export async function POST(request: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const service = createServiceClient();
  const { workspaceId } = await activeWorkspace(service, user.id);
  const { entitlement } = await loadEntitlement(service, workspaceId);
  if (!entitlement.canCreate) {
    return NextResponse.json(
      {
        error:
          entitlement.state === "active"
            ? "You've used this month's proposals on your plan"
            : "Your free trial has ended",
        code: UPGRADE_REQUIRED,
      },
      { status: 403 }
    );
  }

  const body = await request.json().catch(() => ({}));
  let title =
    typeof body.title === "string" && body.title.trim()
      ? body.title.trim().slice(0, 200)
      : "Untitled proposal";
  let content =
    body.content && typeof body.content === "object" ? body.content : null;
  let depositAmount: number | null = null;
  let depositPercent: number | null = null;

  const template = builtInTemplate(body.template);
  if (template) {
    title = template.name;
    content = template.content;
  }

  if (isUuid(body.duplicateOf)) {
    // Start a new proposal from one in this workspace, for the next client.
    const { data: source } = await service
      .from("proposals")
      .select("title, content, deposit_amount, deposit_percent")
      .eq("id", body.duplicateOf)
      .eq("workspace_id", workspaceId)
      .maybeSingle();
    if (!source) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }
    title = `${source.title} (copy)`.slice(0, 200);
    content = source.content;
    depositAmount = source.deposit_amount;
    depositPercent = source.deposit_percent;
  }

  const { data, error } = await service
    .from("proposals")
    .insert({
      workspace_id: workspaceId,
      user_id: user.id,
      title,
      content,
      deposit_amount: depositAmount,
      deposit_percent: depositPercent,
    })
    .select("*")
    .single();

  if (error) {
    await reportError("proposals", error, "Proposal query failed");
    return NextResponse.json({ error: "Something went wrong. Please try again." }, { status: 500 });
  }

  return NextResponse.json({ proposal: data }, { status: 201 });
}
