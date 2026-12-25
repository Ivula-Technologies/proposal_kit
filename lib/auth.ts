import { betterAuth } from "better-auth";
import { APIError } from "better-auth/api";
import { magicLink } from "better-auth/plugins";

import { getPool } from "@/lib/db/pool";
import { emailConfigured, sendMagicLinkEmail } from "@/lib/resend";

export const AUTH_COOKIE_PREFIX = "proposalkit";

const googleId = process.env.GOOGLE_CLIENT_ID;
const googleSecret = process.env.GOOGLE_CLIENT_SECRET;

/** Google sign-in shows only when both Google keys are set. */
export const googleEnabled = !!googleId && !!googleSecret;

/**
 * Sign-in: email magic link (sent with Resend) and Google. Sessions and
 * accounts live in the auth_* tables in Neon (db/schema.sql). A new user's
 * profile and own workspace are made by the on_auth_user_created trigger.
 */
export const auth = betterAuth({
  appName: "ProposalKit",
  // Behind cPanel's Passenger the request says localhost:3000, so links and
  // redirects are built from the public address.
  baseURL: process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000",
  secret: process.env.BETTER_AUTH_SECRET,
  database: getPool(),
  user: { modelName: "auth_user" },
  session: {
    modelName: "auth_session",
    expiresIn: 60 * 60 * 24 * 30, // 30 days
    updateAge: 60 * 60 * 24, // refreshed once a day of use
  },
  account: {
    modelName: "auth_account",
    accountLinking: { enabled: true, trustedProviders: ["google"] },
  },
  verification: { modelName: "auth_verification" },
  advanced: {
    cookiePrefix: AUTH_COOKIE_PREFIX,
    // UUIDs (made by Postgres) so ids match profiles.id. Must be "uuid", not a
    // custom function: one-time checks derive their ids in this format too.
    database: { generateId: "uuid" },
  },
  socialProviders: googleEnabled
    ? {
        google: {
          clientId: googleId!,
          clientSecret: googleSecret!,
          prompt: "select_account",
        },
      }
    : {},
  plugins: [
    magicLink({
      expiresIn: 60 * 15,
      sendMagicLink: async ({ email, url }) => {
        if (!emailConfigured()) {
          throw new APIError("SERVICE_UNAVAILABLE", {
            message:
              "Email sign-in isn't set up yet. Use Google, or try again later.",
          });
        }
        await sendMagicLinkEmail({ to: email, url });
      },
    }),
  ],
});
