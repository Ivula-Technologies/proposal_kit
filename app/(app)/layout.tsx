import Link from "next/link";
import { redirect } from "next/navigation";

import { createClient, createServiceClient } from "@/lib/supabase/server";
import { activeWorkspace, describeWorkspaces } from "@/lib/workspace";
import { loadEntitlement } from "@/lib/billing";
import { Navbar } from "@/components/shared/Navbar";
import { Sidebar } from "@/components/shared/Sidebar";
import { InstallBanner } from "@/components/shared/InstallBanner";

export default async function AppLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) redirect("/login");

  // The plan belongs to the workspace being shown (its owner's account).
  const service = createServiceClient();
  const { workspaceId, role, memberships } = await activeWorkspace(
    service,
    user.id,
  );
  const { entitlement } = await loadEntitlement(service, workspaceId);
  const workspaces =
    memberships.length > 1
      ? await describeWorkspaces(service, memberships, user.id)
      : [];
  const isOwner = role === "owner";

  let banner: string | null = null;
  if (
    entitlement.state === "trial" &&
    entitlement.trialDaysLeft <= 7 &&
    isOwner
  ) {
    banner = `${entitlement.trialDaysLeft} day${entitlement.trialDaysLeft === 1 ? "" : "s"} left in your free trial.`;
  } else if (entitlement.state === "trial_ended") {
    banner = isOwner
      ? "Your free trial has ended. Links you already sent still work."
      : "This team's free trial has ended. Ask the owner to choose a plan.";
  } else if (entitlement.state === "inactive") {
    banner = isOwner
      ? "Your plan isn't active. Links you already sent still work."
      : "This team's plan isn't active. Ask the owner to reactivate it.";
  }

  return (
    <div className="flex h-screen h-dvh flex-col pt-[env(safe-area-inset-top)]">
      <Navbar
        email={user.email ?? null}
        workspaces={workspaces.map((w) => ({
          id: w.workspaceId,
          name: w.name,
        }))}
        activeWorkspaceId={workspaceId}
      />
      <InstallBanner />
      {banner && (
        <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 bg-brand-navy px-4 py-2 text-center text-sm text-white">
          <span>{banner}</span>
          {/* Plans are chosen on the website, never in the Google Play app (lib/app-platform.ts). */}
          {isOwner && (
            <Link
              href="/settings#billing"
              data-hide-in-app
              className="font-semibold text-brand-cyan underline-offset-2 hover:underline"
            >
              Choose a plan
            </Link>
          )}
        </div>
      )}
      <div className="flex flex-1 overflow-hidden">
        <Sidebar />
        <main className="flex-1 overflow-y-auto pb-[calc(4rem+env(safe-area-inset-bottom))] md:pb-0">
          {children}
        </main>
      </div>
    </div>
  );
}
