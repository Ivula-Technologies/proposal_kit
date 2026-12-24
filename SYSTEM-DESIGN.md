# ProposalKit system design

ProposalKit is built for one person to run. There is one Node app on cPanel, plus four managed services: Neon (the Postgres database, which also holds logins and signature images), Stripe (payments), Resend (email) and GitHub (code, builds, backups). Sign-in is Better Auth, a library inside the app, so there is no separate login service to sign up for. There are no queues, workers or extra servers to look after.

```
client browser ──> cPanel Node app (Next.js + Better Auth) ──> Neon (Postgres)
                         │        │
                         │        └──> Resend (emails)
                         └──> Stripe (subscriptions + client deposits)
                              Stripe ──webhooks──> /api/webhooks/stripe
cPanel cron (daily) ──> /api/cron/daily      UptimeRobot ──> /api/health
GitHub Actions: build package on every push, weekly encrypted DB backup
```

## Tenants (workspaces)

All customers share one Neon database; nothing is created per customer.

- A **workspace** is one paying account. Its id is the owner's profile id, so the plan, trial, Stripe billing and payout account stay on the owner's profile. Someone with no teammates is a one-person workspace.
- `workspace_members` lists who is in each workspace and their role: **owner** (billing, payouts, roles), **admin** (invites and removes members), **member** (works on proposals).
- Every proposal carries `workspace_id` (the tenant) and `user_id` (who wrote it). Opened, signed and deposit emails go to the person who wrote it while they're still on the team, otherwise to the owner.
- People join through a one-time invite link (`/api/team/join`, 14 days, must sign in with the invited email; only a hash of the token is stored). Solo has 1 seat, Pro and the trial have 5.
- Someone in more than one workspace switches in the top bar; the choice is a cookie and is always re-checked against membership.
- The database function `is_workspace_member()` is the one rule every policy uses. Queries made for a signed-in person run as the `app_user` role with their id set (`lib/db/client.ts`), so a missed filter in code still can't return another tenant's rows. Webhooks, crons and the public signing page use the owner connection after checking the request themselves.

## What keeps it reliable

| Risk | What handles it |
| --- | --- |
| Client double-clicks Pay, or opens two tabs | The open Stripe Checkout for a deposit is reused (`proposals.deposit_checkout_session`), so only one payment can start. |
| Stripe sends a webhook twice, or we crash halfway | Webhook updates only change rows that aren't already paid (`deposit_paid = false`), and only the update that flipped it sends the email. A failure returns 500, so Stripe retries for up to 3 days. |
| Two people sign at once | Signing claims the proposal in one conditional update. The second signer gets "already signed". |
| Sender edits after the client opened the page | Signing checks a content fingerprint and asks the client to reload. |
| Spam or abuse on public pages | Per-IP limits on signing, responding, checkout and view tracking (`lib/rate-limit.ts`). Proposal ids are unguessable UUIDs. |
| One customer seeing another customer's data | Multi-tenant by workspace (below). Row Level Security on every table checks workspace membership, and every API route, cron job, PDF and signature file is looked up by `workspace_id`. Writes go through API routes that also check the plan's limits. |
| Something breaks and nobody notices | Errors are stored in `app_events`. The daily cron emails `ADMIN_EMAIL` a digest on days with errors. `/api/health` returns 503 when settings are missing, the database is down, or the daily cron has not run in the last 26 hours (including never: run the cron command once right after the first deploy so health turns green). UptimeRobot watches it. |
| Losing the database | A weekly encrypted backup runs in GitHub Actions and is kept 90 days, signature images included. Neon can also restore the database to a recent point in time (how far back depends on the plan). |
| A bad deploy | Uploads are manual zips. Keep the previous zip, and re-upload it to roll back. `schema.sql` only adds things, so it is safe to re-run. |

Growth path, when it's needed: a paid Neon plan keeps a longer restore history and stops the database pausing when idle (the first request after a quiet spell takes a second longer on the free plan). If signature images ever grow large, move the `files` table to object storage. If the app ever runs on more than one server, move the rate limiter into Postgres. None of this is needed at today's size.

## Your one-time setup

1. **cPanel env var** `ADMIN_EMAIL`: where the daily error digest goes.
2. **UptimeRobot** (free): an HTTP monitor on `https://<your app>/api/health`, every 5 minutes, alerting your email.
3. **GitHub secrets** (repo Settings > Secrets and variables > Actions):
   - `NEON_DATABASE_URL`: Neon > Connect, with **Connection pooling OFF** (the host without `-pooler`).
   - `BACKUP_PASSPHRASE`: any long passphrase. Save it in your password manager; without it a backup can't be opened.

   Then run **Actions > Back up database** once by hand to check it works.
4. Re-run `db/schema.sql` in the Neon SQL Editor after each upgrade.

## Restoring a backup

1. Download the newest `proposalkit-db-backup` artifact from **Actions > Back up database**.
2. Decrypt it: `gpg -d proposalkit-YYYY-MM-DD.sql.gz.gpg | gunzip > backup.sql` (it asks for `BACKUP_PASSPHRASE`).
3. Create a new Neon project, then run `psql "<new direct connection string>" -f backup.sql`, then run `db/schema.sql` once more to restore the `app_user` role and its grants.
4. Point `DATABASE_URL` at the new project and restart. Logins, sessions and signature images come back with it.

## Testing changes safely (staging)

Use Stripe **test mode** keys and a Neon **branch** (or a second free project) on your own computer (`npm run dev` with a `.env.local`). Then push. GitHub runs lint, type checks and tests (including the database and row-security checks in `tests/db.test.ts` against a throwaway Postgres) on every push before you upload anything. Test card: `4242 4242 4242 4242`.
