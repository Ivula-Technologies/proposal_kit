import { createClient, createServiceClient } from "@/lib/supabase/server";
import { loadEntitlement, PLANS } from "@/lib/billing";
import { getStripe } from "@/lib/stripe";
import { syncConnectedAccount } from "@/lib/connect";
import { toTier } from "@/components/shared/PricingCard";
import { activeWorkspace, canManageTeam, listTeam, workspaceName } from "@/lib/workspace";
import { SettingsClient } from "./SettingsClient";
import { TeamCard, type TeamInvite } from "./TeamCard";

const TEAM_NOTICES: Record<string, string> = {
  invalid: "That invite link isn't valid. Ask for a new one.",
  expired: "That invite has expired. Ask for a new one.",
  used: "That invite has already been used.",
  wrong_email: "That invite was sent to a different email. Sign in with that address to join.",
  full: "That team has no free places left. Ask its owner to upgrade.",
  error: "Couldn't join the team. Please try the link again.",
};

export const dynamic = "force-dynamic";

export default async function SettingsPage(props: {
  searchParams: Promise<{ payouts?: string; billing?: string; team?: string }>;
}) {
  const searchParams = await props.searchParams;
  const {
    data: { user },
  } = await (await createClient()).auth.getUser();

  const service = createServiceClient();
  // Billing and payouts are always the person's own account; the team card
  // shows the workspace currently open.
  let { profile, entitlement } = await loadEntitlement(service, user!.id);
  const { workspaceId, role } = await activeWorkspace(service, user!.id);
  const isOwner = workspaceId === user!.id;
  const [members, team, { data: invites }] = await Promise.all([
    listTeam(service, workspaceId),
    isOwner ? Promise.resolve({ profile, entitlement }) : loadEntitlement(service, workspaceId),
    canManageTeam(role)
      ? service
          .from("workspace_invites")
          .select("id, email, role, expires_at")
          .eq("workspace_id", workspaceId)
          .is("accepted_at", null)
          .gt("expires_at", new Date().toISOString())
          .order("created_at", { ascending: true })
      : Promise.resolve({ data: [] }),
  ]);

  // Coming back from Stripe onboarding: refresh the account status right
  // away instead of waiting for the account.updated webhook.
  if (profile?.stripe_account_id && !profile.charges_enabled) {
    try {
      const account = await getStripe().accounts.retrieve(profile.stripe_account_id);
      await syncConnectedAccount(service, account);
      ({ profile, entitlement } = await loadEntitlement(service, user!.id));
    } catch (err) {
      console.error("Couldn't refresh Stripe account", err);
    }
  }

  const teamName = isOwner && !profile?.business_name ? "your workspace" : workspaceName(team.profile);

  return (
    <SettingsClient
      isOwner={isOwner}
      teamName={teamName}
      team={
        <TeamCard
          teamName={teamName}
          me={user!.id}
          myRole={role}
          members={members}
          invites={(invites ?? []) as TeamInvite[]}
          seats={team.entitlement.seats}
        />
      }
      profile={{
        full_name: profile?.full_name ?? "",
        business_name: profile?.business_name ?? "",
        email: profile?.email ?? user!.email ?? "",
        hasPayoutAccount: !!profile?.stripe_account_id,
        chargesEnabled: !!profile?.charges_enabled,
        hasBillingAccount: !!profile?.stripe_customer_id,
        subscriptionStatus: profile?.subscription_status ?? null,
        currentPeriodEnd: profile?.current_period_end ?? null,
      }}
      entitlement={entitlement}
      plans={Object.values(PLANS).map((plan) => ({
        tier: toTier(plan),
        available: !!plan.priceId,
      }))}
      notice={
        searchParams.team && TEAM_NOTICES[searchParams.team]
          ? TEAM_NOTICES[searchParams.team]
          : searchParams.billing === "success"
          ? "Thanks! Your plan is active. It can take a few seconds to show here."
          : searchParams.payouts === "return" && !profile?.charges_enabled
            ? "Stripe is still reviewing your details. Finish any remaining steps to start taking deposits."
            : null
      }
    />
  );
}
