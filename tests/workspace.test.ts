import { describe, expect, it } from "vitest";

import { computeEntitlement, PLANS } from "@/lib/billing";
import {
  canManageTeam,
  hashInviteToken,
  inviteProblem,
  isInviteToken,
  newInviteToken,
  pickWorkspace,
  type Membership,
} from "@/lib/workspace";

const ME = "11111111-1111-1111-1111-111111111111";
const TEAM = "22222222-2222-2222-2222-222222222222";
const OTHER = "33333333-3333-3333-3333-333333333333";

const own: Membership = { workspaceId: ME, role: "owner" };
const team: Membership = { workspaceId: TEAM, role: "member" };

describe("pickWorkspace", () => {
  it("uses the workspace chosen in the switcher", () => {
    expect(pickWorkspace([team, own], ME, ME)).toEqual(own);
    expect(pickWorkspace([team, own], TEAM, ME)).toEqual(team);
  });

  it("ignores a chosen workspace the person no longer belongs to", () => {
    expect(pickWorkspace([own], OTHER, ME)).toEqual(own);
  });

  it("opens the team someone joined when nothing is chosen", () => {
    expect(pickWorkspace([team, own], undefined, ME)).toEqual(team);
  });

  it("falls back to the person's own workspace", () => {
    expect(pickWorkspace([own], null, ME)).toEqual(own);
    expect(pickWorkspace([], null, ME)).toEqual(own);
  });
});

describe("roles", () => {
  it("lets owners and admins manage the team", () => {
    expect(canManageTeam("owner")).toBe(true);
    expect(canManageTeam("admin")).toBe(true);
    expect(canManageTeam("member")).toBe(false);
  });
});

describe("invites", () => {
  const now = Date.parse("2026-12-17T00:00:00Z");
  const open = { email: "Sam@Studio.com", expires_at: "2026-12-20T00:00:00Z", accepted_at: null };

  it("makes url-safe tokens and stores only a hash", () => {
    const token = newInviteToken();
    expect(isInviteToken(token)).toBe(true);
    expect(hashInviteToken(token)).toMatch(/^[0-9a-f]{64}$/);
    expect(hashInviteToken(token)).not.toContain(token);
    expect(isInviteToken("short")).toBe(false);
    expect(isInviteToken("x".repeat(31) + "/")).toBe(false);
  });

  it("accepts the invited email in any case", () => {
    expect(inviteProblem(open, "sam@studio.com", now)).toBeNull();
  });

  it("refuses another email, an expired invite or a used one", () => {
    expect(inviteProblem(open, "someone@else.com", now)).toBe("wrong_email");
    expect(inviteProblem(open, null, now)).toBe("wrong_email");
    expect(inviteProblem({ ...open, expires_at: "2026-12-16T00:00:00Z" }, "sam@studio.com", now)).toBe("expired");
    expect(inviteProblem({ ...open, accepted_at: "2026-12-16T00:00:00Z" }, "sam@studio.com", now)).toBe("used");
  });
});

describe("seats", () => {
  const now = Date.parse("2026-12-17T00:00:00Z");
  const base = { created_at: "2026-12-01T00:00:00Z" };

  it("gives Pro and the trial a team, Solo one person", () => {
    expect(PLANS.solo.seats).toBe(1);
    expect(PLANS.pro.seats).toBe(5);
    expect(
      computeEntitlement({ ...base, plan: "pro", subscription_status: "active", trial_ends_at: null }, 0, now).seats
    ).toBe(5);
    expect(
      computeEntitlement({ ...base, plan: "solo", subscription_status: "active", trial_ends_at: null }, 0, now).seats
    ).toBe(1);
    expect(
      computeEntitlement({ ...base, plan: null, subscription_status: null, trial_ends_at: "2026-12-20T00:00:00Z" }, 0, now).seats
    ).toBe(5);
    expect(
      computeEntitlement({ ...base, plan: null, subscription_status: null, trial_ends_at: "2026-12-10T00:00:00Z" }, 0, now).seats
    ).toBe(1);
  });
});
