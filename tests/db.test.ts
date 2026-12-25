/**
 * Database checks against a real Postgres: the schema, row-level security for
 * signed-in people, and the query builder the routes use.
 *
 * Runs only when TEST_DATABASE_URL points at an EMPTY throwaway database
 * whose login can create roles (CI starts one; locally, any Postgres 15+).
 * It drops and recreates the public schema. Also signs a person in end to
 * end with a magic link (Better Auth), with the email captured.
 */
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const url = process.env.TEST_DATABASE_URL;
const sent: { to: string; url: string }[] = [];

vi.mock("@/lib/resend", () => ({
  emailConfigured: () => true,
  sendMagicLinkEmail: async (args: { to: string; url: string }) => {
    sent.push(args);
  },
}));

describe.skipIf(!url)("database (Neon schema + query builder)", async () => {
  process.env.DATABASE_URL = url;
  process.env.NEXT_PUBLIC_APP_URL = "http://localhost:3000";
  process.env.BETTER_AUTH_SECRET = "test-secret-test-secret-test-secret-123";
  const { getPool } = await import("@/lib/db/pool");
  const { makeDb, ownerRunner, userRunner } = await import("@/lib/db/client");
  const { auth } = await import("@/lib/auth");

  const owner = makeDb(ownerRunner);
  const alice = randomUUID();
  const bob = randomUUID();
  const outsider = randomUUID();
  let aliceProposal = "";
  let signedProposal = "";

  beforeAll(async () => {
    const pool = getPool();
    await pool.query(
      "drop schema if exists public cascade; create schema public;",
    );
    const schema = readFileSync("db/schema.sql", "utf8");
    await pool.query(schema);
    await pool.query(schema); // safe to re-run

    for (const [id, email] of [
      [alice, "alice@example.com"],
      [bob, "bob@example.com"],
      [outsider, "eve@example.com"],
    ]) {
      await pool.query(
        "insert into auth_user (id, name, email) values ($1, $2, $3)",
        [id, "", email],
      );
    }
  });

  afterAll(async () => {
    await getPool().end();
  });

  it("gives every new login a profile and its own workspace", async () => {
    const { data: profile } = await owner
      .from("profiles")
      .select("id, email")
      .eq("id", alice)
      .single();
    expect(profile).toEqual({ id: alice, email: "alice@example.com" });
    const { data: members } = await owner
      .from("workspace_members")
      .select("workspace_id, role")
      .eq("user_id", alice);
    expect(members).toEqual([{ workspace_id: alice, role: "owner" }]);
  });

  it("writes and reads rows with the query builder", async () => {
    const { data: created, error } = await owner
      .from("proposals")
      .insert({
        user_id: alice,
        workspace_id: alice,
        title: "Website",
        content: { type: "doc", content: [] },
      })
      .select("id, title, content, created_at")
      .single();
    expect(error).toBeNull();
    expect(created.title).toBe("Website");
    expect(created.content).toEqual({ type: "doc", content: [] });
    expect(new Date(created.created_at).toISOString()).toBe(created.created_at);
    aliceProposal = created.id;

    const { data: signed } = await owner
      .from("proposals")
      .insert({
        user_id: alice,
        workspace_id: alice,
        title: "Signed",
        status: "signed",
        expires_on: "2027-01-31",
      })
      .select("id, expires_on")
      .single();
    expect(signed.expires_on).toBe("2027-01-31");
    signedProposal = signed.id;

    const { data: updated } = await owner
      .from("proposals")
      .update({ client_name: "Acme" })
      .eq("id", aliceProposal)
      .select("client_name")
      .maybeSingle();
    expect(updated).toEqual({ client_name: "Acme" });

    const { count } = await owner
      .from("proposals")
      .select("id", { count: "exact", head: true })
      .eq("workspace_id", alice);
    expect(count).toBe(2);

    const { data: list } = await owner
      .from("proposals")
      .select("title")
      .in("id", [aliceProposal, signedProposal])
      .not("client_name", "is", null)
      .order("created_at", { ascending: false })
      .limit(5);
    expect(list).toEqual([{ title: "Website" }]);

    const { data: none } = await owner
      .from("proposals")
      .select("id")
      .in("id", []);
    expect(none).toEqual([]);

    const { data: missing, error: missingError } = await owner
      .from("proposals")
      .select("id")
      .eq("id", randomUUID())
      .maybeSingle();
    expect(missing).toBeNull();
    expect(missingError).toBeNull();
  });

  it("upserts on a key", async () => {
    await owner
      .from("app_status")
      .upsert({ key: "cron:daily", value: "a" }, { onConflict: "key" });
    await owner
      .from("app_status")
      .upsert({ key: "cron:daily", value: "b" }, { onConflict: "key" });
    const { data } = await owner
      .from("app_status")
      .select("value")
      .eq("key", "cron:daily")
      .single();
    expect(data.value).toBe("b");
  });

  it("adds teammates through join_workspace with a seat limit", async () => {
    const first = await owner.rpc("join_workspace", {
      ws: alice,
      member: bob,
      member_role: "member",
      seat_limit: 2,
    });
    expect(first).toMatchObject({ data: "joined", error: null });
    const again = await owner.rpc("join_workspace", {
      ws: alice,
      member: bob,
      member_role: "member",
      seat_limit: 2,
    });
    expect(again.data).toBe("already");
    const full = await owner.rpc("join_workspace", {
      ws: alice,
      member: outsider,
      member_role: "member",
      seat_limit: 2,
    });
    expect(full.data).toBe("full");
  });

  it("only shows signed-in people their workspaces' rows", async () => {
    const asBob = makeDb(userRunner(bob));
    const asEve = makeDb(userRunner(outsider));
    const signedOut = makeDb(userRunner(null));

    const { data: bobSees } = await asBob
      .from("proposals")
      .select("id")
      .eq("workspace_id", alice);
    expect(bobSees).toHaveLength(2);
    const { data: eveSees } = await asEve.from("proposals").select("id");
    expect(eveSees).toEqual([]);
    const { data: anonSees } = await signedOut.from("proposals").select("id");
    expect(anonSees).toEqual([]);

    const { data: eveProfiles } = await asEve.from("profiles").select("id");
    expect(eveProfiles).toEqual([{ id: outsider }]);
  });

  it("blocks writes the browser was never allowed", async () => {
    const asBob = makeDb(userRunner(bob));
    const insert = await asBob
      .from("proposals")
      .insert({ user_id: bob, workspace_id: bob, title: "x" });
    expect(insert.error?.message).toMatch(/permission denied/);
    const plan = await asBob
      .from("profiles")
      .update({ plan: "pro" })
      .eq("id", bob);
    expect(plan.error?.message).toMatch(/permission denied/);
    const members = await asBob
      .from("workspace_members")
      .insert({ workspace_id: bob, user_id: outsider });
    expect(members.error?.message).toMatch(/permission denied/);
    const invites = await asBob.from("workspace_invites").select("id");
    expect(invites.error?.message).toMatch(/permission denied/);
    const sessions = await asBob.from("auth_session").select("id");
    expect(sessions.error?.message).toMatch(/permission denied/);
  });

  it("lets members delete unsigned proposals only", async () => {
    const asBob = makeDb(userRunner(bob));
    await asBob.from("proposals").delete().eq("id", signedProposal);
    const { data: stillThere } = await owner
      .from("proposals")
      .select("id")
      .eq("id", signedProposal)
      .maybeSingle();
    expect(stillThere).not.toBeNull();
  });

  it("stores signature images and shows them only to the workspace", async () => {
    const path = `${signedProposal}/${randomUUID()}.png`;
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
    const up = await owner.storage
      .from("signatures")
      .upload(path, png, { contentType: "image/png" });
    expect(up.error).toBeNull();

    const asBob = makeDb(userRunner(bob));
    const { data: file } = await asBob.storage
      .from("signatures")
      .download(path);
    expect(Buffer.from(await file!.arrayBuffer())).toEqual(png);

    const asEve = makeDb(userRunner(outsider));
    const { data: hidden } = await asEve.storage
      .from("signatures")
      .download(path);
    expect(hidden).toBeNull();

    await owner.storage.from("signatures").remove([path]);
    const { data: gone } = await owner.storage
      .from("signatures")
      .download(path);
    expect(gone).toBeNull();
  });

  it("signs a new person in with a magic link", async () => {
    const res = await auth.handler(
      new Request("http://localhost:3000/api/auth/sign-in/magic-link", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "http://localhost:3000",
        },
        body: JSON.stringify({
          email: "New.Person@example.com",
          callbackURL: "/dashboard",
        }),
      }),
    );
    expect(res.status).toBe(200);
    expect(sent).toHaveLength(1);
    expect(sent[0].url).toMatch(
      /^http:\/\/localhost:3000\/api\/auth\/magic-link\/verify\?token=/,
    );

    const verify = await auth.handler(new Request(sent[0].url));
    expect(verify.status).toBe(302);
    expect(verify.headers.get("location")).toBe(
      "http://localhost:3000/dashboard",
    );
    const cookie = verify.headers.get("set-cookie") ?? "";
    expect(cookie).toMatch(/proposalkit\.session_token=/);

    const session = await auth.api.getSession({
      headers: new Headers({ cookie: cookie.split(";")[0] }),
    });
    expect(session?.user.email).toBe("new.person@example.com");

    const pool = getPool();
    const { rows: profile } = await pool.query(
      "select email from profiles where id = $1",
      [session!.user.id],
    );
    expect(profile).toEqual([{ email: "new.person@example.com" }]);
    const { rows: ws } = await pool.query(
      "select role from workspace_members where workspace_id = $1 and user_id = $1",
      [session!.user.id],
    );
    expect(ws).toEqual([{ role: "owner" }]);

    // The link works once.
    const again = await auth.handler(new Request(sent[0].url));
    expect(again.headers.get("location")).toMatch(/error/);

    // Signing in again later sends a fresh link that works.
    const second = await auth.handler(
      new Request("http://localhost:3000/api/auth/sign-in/magic-link", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "http://localhost:3000",
        },
        body: JSON.stringify({
          email: "new.person@example.com",
          callbackURL: "/settings",
        }),
      }),
    );
    expect(second.status).toBe(200);
    const relogin = await auth.handler(new Request(sent[1].url));
    expect(relogin.headers.get("location")).toBe(
      "http://localhost:3000/settings",
    );
    expect(relogin.headers.get("set-cookie") ?? "").toMatch(
      /proposalkit\.session_token=/,
    );

    // A login that exists but never proved its email (alice, made above)
    // signs in too; Better Auth marks the email verified on the way.
    await auth.handler(
      new Request("http://localhost:3000/api/auth/sign-in/magic-link", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "http://localhost:3000",
        },
        body: JSON.stringify({
          email: "alice@example.com",
          callbackURL: "/dashboard",
        }),
      }),
    );
    const aliceIn = await auth.handler(new Request(sent[2].url));
    expect(aliceIn.headers.get("location")).toBe(
      "http://localhost:3000/dashboard",
    );
    const { rows: verified } = await pool.query(
      'select "emailVerified" from auth_user where id = $1',
      [alice],
    );
    expect(verified).toEqual([{ emailVerified: true }]);
  });
});
