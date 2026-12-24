import { createClient, createServiceClient } from "@/lib/supabase/server";
import { activeWorkspace } from "@/lib/workspace";
import { parseDashboardFilter } from "@/lib/dashboard-filter";
import { DashboardClient } from "./DashboardClient";

export default async function DashboardPage(props: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const initialFilter = parseDashboardFilter(await props.searchParams);
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const service = createServiceClient();
  const { workspaceId, role } = await activeWorkspace(service, user!.id);

  const [{ data: proposals }, { data: profile }] = await Promise.all([
    // RLS also limits this to the person's own workspaces.
    supabase
      .from("proposals")
      .select("*")
      .eq("workspace_id", workspaceId)
      .order("created_at", { ascending: false }),
    // The workspace owner's details (teammates can't read them directly).
    service
      .from("profiles")
      .select("business_name, charges_enabled")
      .eq("id", workspaceId)
      .maybeSingle(),
  ]);

  return (
    <DashboardClient
      initialProposals={proposals ?? []}
      initialFilter={initialFilter}
      // Business name and payouts are the owner's to set up, so they don't
      // sit on a teammate's checklist.
      hasBusinessName={!!profile?.business_name || role !== "owner"}
      payoutsReady={!!profile?.charges_enabled || role !== "owner"}
    />
  );
}
