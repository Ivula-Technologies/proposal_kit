-- ProposalKit database schema (Postgres on Neon)
-- Run the whole file once in the Neon SQL Editor (or psql). Safe to re-run:
-- it creates what's missing and replaces policies and functions.
--
-- Security model: the app server connects as the database owner. Requests
-- made for a signed-in person run inside a transaction that switches to the
-- "app_user" role and sets request.jwt.claim.sub to their id, so the
-- row-level security policies below only return their workspaces' rows.
-- Every write that touches money, plan limits or signatures goes through
-- app/api/* with the owner connection, after the route has checked the user.
--
-- Tenancy: every proposal belongs to a workspace (one paying account, its
-- owner plus invited teammates). All tenants share this one database; RLS
-- and the API routes only ever return rows from workspaces the signed-in
-- person is a member of. See "workspaces" below.

-- ── role and auth.uid() ─────────────────────────────────────────────
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'app_user') then
    create role app_user nologin;
  end if;
end $$;
-- Lets the app's own login switch into the role for a request.
grant app_user to current_user;
grant usage on schema public to app_user;

create schema if not exists auth;
grant usage on schema auth to app_user;
-- The signed-in person's id for this transaction (set by lib/db), or null.
create or replace function auth.uid()
returns uuid
language sql
stable
as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid;
$$;
grant execute on function auth.uid() to app_user;


-- ── sign-in (Better Auth) ───────────────────────────────────────────
-- Tables Better Auth reads and writes (lib/auth.ts names them). Ids are
-- UUIDs so they match profiles.id. Only the server touches these.
create table if not exists auth_user (
  id               uuid primary key default gen_random_uuid(),
  name             text not null default '',
  email            text not null unique,
  "emailVerified"  boolean not null default false,
  image            text,
  "createdAt"      timestamptz not null default now(),
  "updatedAt"      timestamptz not null default now()
);

create table if not exists auth_session (
  id               uuid primary key default gen_random_uuid(),
  "expiresAt"      timestamptz not null,
  token            text not null unique,
  "createdAt"      timestamptz not null default now(),
  "updatedAt"      timestamptz not null default now(),
  "ipAddress"      text,
  "userAgent"      text,
  "userId"         uuid not null references auth_user(id) on delete cascade
);
create index if not exists auth_session_user_idx on auth_session ("userId");

create table if not exists auth_account (
  id                       uuid primary key default gen_random_uuid(),
  "accountId"              text not null,
  "providerId"             text not null,
  "userId"                 uuid not null references auth_user(id) on delete cascade,
  "accessToken"            text,
  "refreshToken"           text,
  "idToken"                text,
  "accessTokenExpiresAt"   timestamptz,
  "refreshTokenExpiresAt"  timestamptz,
  scope                    text,
  password                 text,
  "createdAt"              timestamptz not null default now(),
  "updatedAt"              timestamptz not null default now()
);
create index if not exists auth_account_user_idx on auth_account ("userId");

create table if not exists auth_verification (
  id               uuid primary key default gen_random_uuid(),
  identifier       text not null,
  value            text not null,
  "expiresAt"      timestamptz not null,
  "createdAt"      timestamptz not null default now(),
  "updatedAt"      timestamptz not null default now()
);
create index if not exists auth_verification_identifier_idx on auth_verification (identifier);

alter table auth_user enable row level security;
alter table auth_session enable row level security;
alter table auth_account enable row level security;
alter table auth_verification enable row level security;
revoke all on auth_user, auth_session, auth_account, auth_verification from app_user;


-- ── profiles ────────────────────────────────────────────────────────
create table if not exists profiles (
  id               uuid primary key references auth_user(id) on delete cascade,
  full_name        text,
  business_name    text,
  email            text,
  plan             text,                     -- 'solo' | 'pro' | null (no paid plan)
  created_at       timestamptz default now()
);

alter table profiles add column if not exists trial_ends_at        timestamptz default (now() + interval '14 days');
alter table profiles add column if not exists stripe_customer_id   text unique;
alter table profiles add column if not exists subscription_id      text;
alter table profiles add column if not exists subscription_status  text;   -- Stripe status: active, trialing, past_due, canceled...
alter table profiles add column if not exists current_period_end   timestamptz;
-- Stripe Connect Express account that receives the freelancer's deposits
alter table profiles add column if not exists stripe_account_id    text unique;
alter table profiles add column if not exists charges_enabled      boolean default false;
alter table profiles add column if not exists payouts_enabled      boolean default false;

-- Earlier versions defaulted plan to 'free' and let users write it.
alter table profiles alter column plan drop default;
update profiles set plan = null where plan not in ('solo', 'pro');
update profiles set trial_ends_at = created_at + interval '14 days' where trial_ends_at is null;

alter table profiles enable row level security;
drop policy if exists "owner only" on profiles;
drop policy if exists "owner read" on profiles;
drop policy if exists "owner update" on profiles;
create policy "owner read" on profiles
  for select using (auth.uid() = id);
create policy "owner update" on profiles
  for update using (auth.uid() = id) with check (auth.uid() = id);

-- Users may only change their own display fields. Plan, trial and Stripe
-- columns are written by the server (webhooks) with the service role.
revoke insert, update, delete on profiles from app_user;
grant select on profiles to app_user;
grant update (full_name, business_name) on profiles to app_user;

-- Create the profile row when someone signs up (magic link or Google).
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer set search_path = public
as $$
begin
  insert into public.profiles (id, email, full_name)
  values (new.id, new.email, nullif(new.name, ''))
  on conflict (id) do nothing;
  -- Everyone owns a workspace from day one (its id is their own id).
  insert into public.workspace_members (workspace_id, user_id, role)
  values (new.id, new.id, 'owner')
  on conflict do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth_user;
create trigger on_auth_user_created
  after insert on auth_user
  for each row execute function public.handle_new_user();


-- ── workspaces (teams) ──────────────────────────────────────────────
-- A workspace is one paying account. Its id IS the owner's profile id, so
-- the plan, trial, Stripe billing and payout account stay on the owner's
-- profile, and every existing account is already a one-person workspace:
-- no data is copied and nothing else has to be kept in sync.
-- Profiles for any login created before the profile trigger existed.
insert into profiles (id, email)
select u.id, u.email from auth_user u
on conflict (id) do nothing;

create table if not exists workspace_members (
  workspace_id  uuid not null references profiles(id) on delete cascade,
  user_id       uuid not null references profiles(id) on delete cascade,
  role          text not null default 'member',
  created_at    timestamptz not null default now(),
  primary key (workspace_id, user_id)
);
create index if not exists workspace_members_user_idx on workspace_members (user_id);

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'workspace_members_role_check') then
    alter table workspace_members add constraint workspace_members_role_check
      check (role in ('owner', 'admin', 'member'));
  end if;
  -- The owner is exactly the person whose id the workspace carries.
  if not exists (select 1 from pg_constraint where conname = 'workspace_members_owner_check') then
    alter table workspace_members add constraint workspace_members_owner_check
      check ((role = 'owner') = (workspace_id = user_id));
  end if;
end $$;

insert into workspace_members (workspace_id, user_id, role)
select id, id, 'owner' from profiles
on conflict do nothing;

-- True when the signed-in person belongs to the workspace. Used by every
-- policy below. security definer so it can read workspace_members without
-- the policy on that table calling itself.
create or replace function public.is_workspace_member(ws uuid)
returns boolean
language sql
stable
security definer set search_path = public
as $$
  select exists (
    select 1 from workspace_members
    where workspace_id = ws and user_id = auth.uid()
  );
$$;
revoke all on function public.is_workspace_member(uuid) from public;
grant execute on function public.is_workspace_member(uuid) to app_user;

alter table workspace_members enable row level security;
drop policy if exists "member read" on workspace_members;
create policy "member read" on workspace_members
  for select using (public.is_workspace_member(workspace_id));
-- Joining, roles and removal go through /api/team (service role).
revoke insert, update, delete on workspace_members from app_user;
grant select on workspace_members to app_user;

-- Adds someone to a workspace unless it is already full. The per-workspace
-- lock makes the count-and-insert atomic, so two invites accepted at the
-- same moment can't both take the last seat. Returns 'joined', 'already'
-- or 'full'. Server only.
create or replace function public.join_workspace(ws uuid, member uuid, member_role text, seat_limit int)
returns text
language plpgsql
security definer set search_path = public
as $$
declare
  taken int;
begin
  perform pg_advisory_xact_lock(hashtext('workspace:' || ws::text));
  if exists (select 1 from workspace_members where workspace_id = ws and user_id = member) then
    return 'already';
  end if;
  select count(*) into taken from workspace_members where workspace_id = ws;
  if taken >= seat_limit then
    return 'full';
  end if;
  insert into workspace_members (workspace_id, user_id, role) values (ws, member, member_role);
  return 'joined';
end;
$$;
revoke all on function public.join_workspace(uuid, uuid, text, int) from public, app_user;

-- Invite links. Only a hash of the token is stored; the link itself is
-- emailed (or copied) once. Server only.
create table if not exists workspace_invites (
  id            uuid primary key default gen_random_uuid(),
  workspace_id  uuid not null references profiles(id) on delete cascade,
  email         text not null,
  role          text not null default 'member' check (role in ('admin', 'member')),
  token_hash    text not null unique,
  invited_by    uuid references profiles(id) on delete set null,
  created_at    timestamptz not null default now(),
  expires_at    timestamptz not null default (now() + interval '14 days'),
  accepted_at   timestamptz
);
create unique index if not exists workspace_invites_open_idx
  on workspace_invites (workspace_id, lower(email)) where accepted_at is null;
alter table workspace_invites enable row level security;
revoke all on workspace_invites from app_user;


-- ── proposals ───────────────────────────────────────────────────────
create table if not exists proposals (
  id                 uuid primary key default gen_random_uuid(),
  user_id            uuid references auth_user(id) on delete cascade,
  title              text not null,
  client_name        text,
  client_email       text,
  content            jsonb,     -- TipTap JSON document
  status             text default 'draft',     -- draft|sent|viewed|signed
  viewed_at          timestamptz,
  signed_at          timestamptz,
  created_at         timestamptz default now(),
  updated_at         timestamptz default now()
);

alter table proposals add column if not exists deposit_amount   integer;   -- cents; null = no deposit
alter table proposals add column if not exists deposit_paid     boolean default false;
alter table proposals add column if not exists deposit_paid_at  timestamptz;
alter table proposals add column if not exists deposit_payment_intent text;
-- Follow-ups and expiry
alter table proposals add column if not exists sent_at          timestamptz;  -- last emailed to the client
alter table proposals add column if not exists auto_remind      boolean default true;
alter table proposals add column if not exists reminders_sent   integer default 0;
alter table proposals add column if not exists expires_on       date;         -- last day it can be signed; null = never
-- Client turned it down from the proposal page
alter table proposals add column if not exists declined_at      timestamptz;
alter table proposals add column if not exists decline_reason   text;
-- Grand total of the pricing tables as signed (optional add-ons the client chose included)
alter table proposals add column if not exists accepted_total   integer;   -- cents
-- Deposit as a share of the agreed total (pricing tables). deposit_amount is
-- then worked out from it, and fixed at signing from the client's choices.
alter table proposals add column if not exists deposit_percent  smallint;  -- 1-100
-- The open Stripe Checkout for the deposit, reused so a double click or a
-- second tab cannot start (and charge) two payments.
alter table proposals add column if not exists deposit_checkout_session text;
-- The workspace (tenant) that owns the proposal. user_id is who created it;
-- if that teammate later deletes their login the proposal stays with the
-- workspace instead of disappearing.
alter table proposals add column if not exists workspace_id uuid references profiles(id) on delete cascade;
update proposals set workspace_id = user_id where workspace_id is null;
alter table proposals alter column workspace_id set not null;
alter table proposals drop constraint if exists proposals_user_id_fkey;
alter table proposals add constraint proposals_user_id_fkey
  foreign key (user_id) references auth_user(id) on delete set null;

-- A proposal inserted without a workspace (older app code during an
-- upgrade) lands in its creator's own workspace.
create or replace function public.proposals_default_workspace()
returns trigger
language plpgsql
as $$
begin
  new.workspace_id := coalesce(new.workspace_id, new.user_id);
  return new;
end;
$$;
drop trigger if exists proposals_default_workspace on proposals;
create trigger proposals_default_workspace
  before insert on proposals
  for each row execute function public.proposals_default_workspace();

do $$
begin
  -- Recreated so re-running adds statuses introduced later (declined).
  alter table proposals drop constraint if exists proposals_status_check;
  alter table proposals add constraint proposals_status_check
    check (status in ('draft', 'sent', 'viewed', 'signed', 'declined'));
  if not exists (select 1 from pg_constraint where conname = 'proposals_deposit_check') then
    alter table proposals add constraint proposals_deposit_check
      check (deposit_amount is null or deposit_amount between 50 and 10000000);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'proposals_deposit_percent_check') then
    alter table proposals add constraint proposals_deposit_percent_check
      check (deposit_percent is null or deposit_percent between 1 and 100);
  end if;
end $$;

create index if not exists proposals_user_created_idx on proposals (user_id, created_at desc);
create index if not exists proposals_workspace_created_idx on proposals (workspace_id, created_at desc);
create index if not exists proposals_reminders_idx on proposals (sent_at)
  where auto_remind and status in ('sent', 'viewed');

alter table proposals enable row level security;
drop policy if exists "owner only" on proposals;
drop policy if exists "owner read" on proposals;
drop policy if exists "owner delete" on proposals;
drop policy if exists "member read" on proposals;
drop policy if exists "member delete" on proposals;
create policy "member read" on proposals
  for select using (public.is_workspace_member(workspace_id));
create policy "member delete" on proposals
  for delete using (public.is_workspace_member(workspace_id) and status <> 'signed');

-- Inserts and edits go through /api/proposals so plan limits, signed-lock
-- and deposit rules can't be skipped from the browser.
revoke insert, update on proposals from app_user;
grant select, delete on proposals to app_user;


-- ── signatures ──────────────────────────────────────────────────────
create table if not exists signatures (
  id               uuid primary key default gen_random_uuid(),
  proposal_id      uuid references proposals(id) on delete cascade,
  signer_name      text not null,
  signer_email     text,
  signature_url    text,        -- path of the PNG in the files table (bucket 'signatures')
  ip_address       text,
  user_agent       text,
  signed_at        timestamptz default now()
);
alter table signatures enable row level security;
-- Signatures are only written by /api/sign (service role).
drop policy if exists "public insert" on signatures;
drop policy if exists "owner read" on signatures;
drop policy if exists "member read" on signatures;
create policy "member read" on signatures
  for select using (
    exists (
      select 1 from proposals p
      where p.id = proposal_id and public.is_workspace_member(p.workspace_id)
    )
  );
revoke insert, update, delete on signatures from app_user;
grant select on signatures to app_user;


-- ── templates ───────────────────────────────────────────────────────
create table if not exists templates (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid references auth_user(id) on delete cascade,
  name           text not null,
  category       text,     -- 'consulting','design','dev','marketing','contract'
  content        jsonb,
  is_default     boolean default false,
  created_at     timestamptz default now()
);
alter table templates add column if not exists workspace_id uuid references profiles(id) on delete cascade;
update templates set workspace_id = user_id where workspace_id is null and user_id is not null;
alter table templates enable row level security;
drop policy if exists "owner or default" on templates;
drop policy if exists "member or default" on templates;
create policy "member or default" on templates
  for select using (is_default = true or public.is_workspace_member(workspace_id));
revoke insert, update, delete on templates from app_user;
grant select on templates to app_user;


-- ── updated_at trigger for proposals ───────────────────────────────
create or replace function set_updated_at()
returns trigger as $$
begin
  new.updated_at = now();
  return new;
end;
$$ language plpgsql;

drop trigger if exists proposals_set_updated_at on proposals;
create trigger proposals_set_updated_at
  before update on proposals
  for each row execute function set_updated_at();


-- ── operations ──────────────────────────────────────────────────────
-- Server errors for the daily digest email (kept 30 days), and small
-- key/value status such as when the daily cron last ran. Only the server
-- (service role) reads or writes these.
create table if not exists app_events (
  id          bigserial primary key,
  created_at  timestamptz not null default now(),
  level       text not null default 'error' check (level in ('error', 'info')),
  source      text not null,
  message     text not null,
  detail      text
);
create index if not exists app_events_created_idx on app_events (created_at desc);
alter table app_events enable row level security;
revoke all on app_events from app_user;

create table if not exists app_status (
  key         text primary key,
  value       text,
  updated_at  timestamptz not null default now()
);
alter table app_status enable row level security;
revoke all on app_status from app_user;


-- ── files (signature images) ────────────────────────────────────────
-- Small private files kept in the database, so nothing lives on the cPanel
-- disk and backups cover them. Signature PNGs are at
-- bucket 'signatures', path [proposal_id]/[signature_id].png, written only
-- by /api/sign.
create table if not exists files (
  bucket        text not null,
  path          text not null,
  content       bytea not null,
  content_type  text not null default 'application/octet-stream',
  created_at    timestamptz not null default now(),
  primary key (bucket, path)
);
alter table files enable row level security;
drop policy if exists "member read signatures" on files;
create policy "member read signatures" on files
  for select using (
    bucket = 'signatures'
    and exists (
      select 1 from public.proposals p
      where p.id::text = split_part(path, '/', 1)
        and public.is_workspace_member(p.workspace_id)
    )
  );
revoke insert, update, delete on files from app_user;
grant select on files to app_user;
