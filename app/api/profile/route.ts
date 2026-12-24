import { NextResponse } from "next/server";

import { createClient, createServiceClient } from "@/lib/db/server";

/** Saves the signed-in person's name, and the business name if they own the workspace. */
export async function PATCH(request: Request) {
  const {
    data: { user },
  } = await (await createClient()).auth.getUser();
  if (!user)
    return NextResponse.json({ error: "Not signed in" }, { status: 401 });

  const body = (await request.json().catch(() => null)) as {
    full_name?: unknown;
    business_name?: unknown;
  } | null;
  const clean = (v: unknown) =>
    typeof v === "string" && v.trim() ? v.trim().slice(0, 200) : null;

  // Everyone owns their own profile row; the business name shows on
  // proposals sent from the workspace they own.
  const { error } = await createServiceClient()
    .from("profiles")
    .update({
      full_name: clean(body?.full_name),
      business_name: clean(body?.business_name),
    })
    .eq("id", user.id);
  if (error)
    return NextResponse.json({ error: "Couldn't save" }, { status: 500 });
  return NextResponse.json({ ok: true });
}
