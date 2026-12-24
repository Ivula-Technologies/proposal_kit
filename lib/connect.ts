import type Stripe from "stripe";
import type { Db } from "@/lib/db/client";

/** Copy a connected account's readiness flags onto the owner's profile. */
export async function syncConnectedAccount(
  db: Db,
  account: Stripe.Account
) {
  const { error } = await db
    .from("profiles")
    .update({
      charges_enabled: !!account.charges_enabled,
      payouts_enabled: !!account.payouts_enabled,
    })
    .eq("stripe_account_id", account.id);
  if (error) throw new Error(`connect sync failed: ${error.message}`);
}
