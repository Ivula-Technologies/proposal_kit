import { NextResponse } from "next/server";

import { createClient, createServiceClient } from "@/lib/supabase/server";
import { loadEntitlement, UPGRADE_REQUIRED } from "@/lib/billing";
import { parseExpiry } from "@/lib/followups";
import { defaultSelection, depositFromPercent, documentTotal, parseDepositPercent } from "@/lib/pricing";
import {
  isEmail,
  isUuid,
  MAX_DEPOSIT_CENTS,
  MIN_DEPOSIT_CENTS,
} from "@/lib/validate";
import { reportError } from "@/lib/ops";
import { memberWorkspaceIds } from "@/lib/workspace";

type Updates = Record<string, unknown>;

function parseUpdates(body: Record<string, unknown>): Updates | string {
  const updates: Updates = {};

  if ("title" in body) {
    if (typeof body.title !== "string") return "Invalid title";
    updates.title = body.title.trim().slice(0, 200) || "Untitled proposal";
  }
  for (const key of ["client_name", "client_email"] as const) {
    if (key in body) {
      const value = body[key];
      if (value === null || value === "") {
        updates[key] = null;
      } else if (typeof value === "string") {
        updates[key] = value.trim().slice(0, 200);
      } else {
        return `Invalid ${key}`;
      }
    }
  }
  if (updates.client_email && !isEmail(updates.client_email)) {
    return "Enter a valid client email";
  }
  if ("content" in body) {
    if (body.content !== null && typeof body.content !== "object") {
      return "Invalid content";
    }
    updates.content = body.content;
  }
  if ("deposit_percent" in body) {
    const value = body.deposit_percent;
    if (value === null || value === 0) {
      updates.deposit_percent = null;
    } else {
      const percent = parseDepositPercent(value);
      if (percent === null) return "Deposit percent must be a whole number from 1 to 100";
      updates.deposit_percent = percent;
    }
  }
  if ("deposit_amount" in body) {
    const value = body.deposit_amount;
    if (value === null || value === 0) {
      updates.deposit_amount = null;
    } else if (
      typeof value === "number" &&
      Number.isInteger(value) &&
      value >= MIN_DEPOSIT_CENTS &&
      value <= MAX_DEPOSIT_CENTS
    ) {
      updates.deposit_amount = value;
    } else {
      return "Deposit must be between $0.50 and $100,000";
    }
  }
  if ("expires_on" in body) {
    const value = parseExpiry(body.expires_on);
    if (value === undefined) return "Enter a valid date";
    updates.expires_on = value;
  }
  if ("auto_remind" in body) {
    if (typeof body.auto_remind !== "boolean") return "Invalid auto_remind";
    updates.auto_remind = body.auto_remind;
  }
  if ("status" in body) {
    // Owners can only mark a draft as sent; viewed/signed are set by the
    // public page and the signing route.
    if (body.status !== "sent") return "Invalid status";
    updates.status = "sent";
  }
  return updates;
}

export async function PATCH(
  request: Request,
  props: { params: Promise<{ id: string }> }
) {
  const params = await props.params;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!isUuid(params.id)) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object") {
    return NextResponse.json({ error: "Invalid body" }, { status: 400 });
  }
  const updates = parseUpdates(body);
  if (typeof updates === "string") {
    return NextResponse.json({ error: updates }, { status: 400 });
  }

  const service = createServiceClient();
  const { data: existing } = await service
    .from("proposals")
    .select("id, workspace_id, status, content, deposit_percent")
    .eq("id", params.id)
    .in("workspace_id", await memberWorkspaceIds(service, user.id))
    .maybeSingle();

  if (!existing) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  if (existing.status === "signed") {
    return NextResponse.json(
      { error: "Signed proposals can't be changed" },
      { status: 409 }
    );
  }

  const { profile, entitlement } = await loadEntitlement(service, existing.workspace_id);
  if (!entitlement.canEdit) {
    return NextResponse.json(
      { error: "Your free trial has ended", code: UPGRADE_REQUIRED },
      { status: 403 }
    );
  }
  // A percentage deposit sets deposit_amount from the total with the default
  // add-ons, so emails and the dashboard show a figure. Signing fixes it from
  // the client's actual choices.
  const percent =
    "deposit_percent" in updates
      ? (updates.deposit_percent as number | null)
      : existing.deposit_percent;
  if (percent !== null && ("deposit_percent" in updates || "content" in updates)) {
    const content = "content" in updates ? updates.content : existing.content;
    const json = content as Parameters<typeof documentTotal>[0];
    updates.deposit_amount = depositFromPercent(
      documentTotal(json, defaultSelection(json)),
      percent
    );
  }
  if ((updates.deposit_amount || updates.deposit_percent) && !profile?.charges_enabled) {
    return NextResponse.json(
      { error: "Set up payouts in Settings before asking for a deposit" },
      { status: 400 }
    );
  }
  if (updates.status === "sent" && existing.status !== "draft") {
    delete updates.status;
  }
  if (Object.keys(updates).length === 0) {
    return NextResponse.json({ proposal: existing });
  }

  const { data, error } = await service
    .from("proposals")
    .update(updates)
    .eq("id", params.id)
    .eq("workspace_id", existing.workspace_id)
    .neq("status", "signed")
    .select("*")
    .maybeSingle();

  if (error) {
    await reportError("proposals", error, "Proposal query failed");
    return NextResponse.json({ error: "Something went wrong. Please try again." }, { status: 500 });
  }
  if (!data) {
    return NextResponse.json(
      { error: "Signed proposals can't be changed" },
      { status: 409 }
    );
  }

  return NextResponse.json({ proposal: data });
}

export async function DELETE(
  _request: Request,
  props: { params: Promise<{ id: string }> }
) {
  const params = await props.params;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  if (!isUuid(params.id)) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  // Signed proposals are the record of an agreement, so they stay. RLS
  // limits the delete to workspaces the person belongs to.
  const { data, error } = await supabase
    .from("proposals")
    .delete()
    .eq("id", params.id)
    .neq("status", "signed")
    .select("id");

  if (error) {
    await reportError("proposals", error, "Proposal query failed");
    return NextResponse.json({ error: "Something went wrong. Please try again." }, { status: 500 });
  }
  if (!data?.length) {
    return NextResponse.json(
      { error: "Signed proposals can't be deleted" },
      { status: 409 }
    );
  }

  return NextResponse.json({ ok: true });
}
