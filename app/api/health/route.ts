import { createServiceClient } from "@/lib/db/server";
import { cronHealth, lastCronRun } from "@/lib/ops";

export const dynamic = "force-dynamic";

// GET /api/health - for UptimeRobot or any monitor. 200 when the required
// settings are present and the database answers, otherwise 503 with the
// names (never the values) of what's missing.
const REQUIRED = [
  "NEXT_PUBLIC_APP_URL",
  "DATABASE_URL",
  "BETTER_AUTH_SECRET",
  "STRIPE_SECRET_KEY",
  "STRIPE_WEBHOOK_SECRET",
  "STRIPE_CONNECT_WEBHOOK_SECRET",
  "STRIPE_PRICE_SOLO",
  "STRIPE_PRICE_PRO",
  "RESEND_API_KEY",
  "RESEND_FROM_EMAIL",
  "CRON_SECRET",
];

export async function GET() {
  const missing = REQUIRED.filter((name) => !process.env[name]);

  let database = "skipped";
  // "ok", "never" (no run recorded yet) or "stale" (none for over 26 hours,
  // so reminders and the error digest have stopped).
  let dailyCron = "unknown";
  if (process.env.DATABASE_URL) {
    try {
      const db = createServiceClient();
      const { error } = await db
        .from("profiles")
        .select("id", { head: true, count: "exact" })
        .limit(1);
      database = error ? "error" : "ok";
      if (!error) dailyCron = cronHealth(await lastCronRun(db, "daily"));
    } catch {
      database = "error";
    }
  }

  const ok = missing.length === 0 && database === "ok" && dailyCron === "ok";
  return Response.json(
    { ok, database, dailyCron, missing, time: new Date().toISOString() },
    { status: ok ? 200 : 503, headers: { "Cache-Control": "no-store" } }
  );
}
