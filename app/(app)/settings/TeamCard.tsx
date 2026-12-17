"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Copy, Loader2 } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { TeamMember, WorkspaceRole } from "@/lib/workspace";

export interface TeamInvite {
  id: string;
  email: string;
  role: "admin" | "member";
  expires_at: string;
}

const ROLE_LABEL: Record<WorkspaceRole, string> = {
  owner: "Owner",
  admin: "Admin",
  member: "Member",
};

async function call(path: string, method: string, body?: unknown) {
  const res = await fetch(path, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? "Something went wrong");
  return data;
}

export function TeamCard({
  teamName,
  me,
  myRole,
  members,
  invites,
  seats,
}: {
  teamName: string;
  me: string;
  myRole: WorkspaceRole;
  members: TeamMember[];
  invites: TeamInvite[];
  seats: number;
}) {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<"member" | "admin">("member");
  const [busy, setBusy] = useState<string | null>(null);
  const [lastLink, setLastLink] = useState<string | null>(null);

  const canManage = myRole === "owner" || myRole === "admin";
  const used = members.length + invites.length;
  const full = used >= seats;

  async function run(key: string, fn: () => Promise<void>) {
    setBusy(key);
    try {
      await fn();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Something went wrong");
    } finally {
      setBusy(null);
    }
  }

  function invite(e: React.FormEvent) {
    e.preventDefault();
    run("invite", async () => {
      const data = await call("/api/team/invites", "POST", { email, role });
      setEmail("");
      setLastLink(data.link);
      toast.success(
        data.emailed
          ? "Invite sent"
          : "Invite ready. Copy the link and send it to them.",
      );
      router.refresh();
    });
  }

  function remove(member: TeamMember) {
    const leaving = member.userId === me;
    run(member.userId, async () => {
      await call(`/api/team/members/${member.userId}`, "DELETE");
      toast.success(leaving ? `You left ${teamName}` : "Removed from the team");
      if (leaving) router.push("/dashboard");
      router.refresh();
    });
  }

  function changeRole(member: TeamMember, next: "admin" | "member") {
    run(member.userId, async () => {
      await call(`/api/team/members/${member.userId}`, "PATCH", { role: next });
      router.refresh();
    });
  }

  function cancelInvite(id: string) {
    run(id, async () => {
      await call(`/api/team/invites/${id}`, "DELETE");
      router.refresh();
    });
  }

  return (
    <Card id="team">
      <CardHeader>
        <CardTitle className="text-lg">Team</CardTitle>
      </CardHeader>
      <CardContent className="space-y-5 text-sm">
        <p className="text-neutral-muted">
          Everyone on {teamName} sees and works on the same proposals. Payouts
          and the plan stay with the owner.{" "}
          {seats > 1
            ? `${used} of ${seats} places used.`
            : "Your plan is for one person; Pro adds up to 5."}
        </p>

        <ul className="divide-y divide-neutral-border rounded-md border border-neutral-border">
          {members.map((member) => {
            const removable =
              member.role !== "owner" &&
              (member.userId === me ||
                myRole === "owner" ||
                (myRole === "admin" && member.role === "member"));
            return (
              <li
                key={member.userId}
                className="flex flex-wrap items-center justify-between gap-2 px-3 py-2"
              >
                <div className="min-w-0">
                  <p className="truncate font-medium text-brand-navy">
                    {member.name || member.email || "Teammate"}
                    {member.userId === me && " (you)"}
                  </p>
                  {member.name && member.email && (
                    <p className="truncate text-neutral-muted">
                      {member.email}
                    </p>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  {myRole === "owner" && member.role !== "owner" ? (
                    <select
                      aria-label={`Role for ${member.email ?? "teammate"}`}
                      value={member.role}
                      disabled={busy !== null}
                      onChange={(e) =>
                        changeRole(member, e.target.value as "admin" | "member")
                      }
                      className="rounded-md border border-neutral-border bg-white px-2 py-1"
                    >
                      <option value="member">Member</option>
                      <option value="admin">Admin</option>
                    </select>
                  ) : (
                    <span className="text-neutral-muted">
                      {ROLE_LABEL[member.role]}
                    </span>
                  )}
                  {removable && (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="text-red-600"
                      disabled={busy !== null}
                      onClick={() => remove(member)}
                    >
                      {busy === member.userId && (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      )}
                      {member.userId === me ? "Leave" : "Remove"}
                    </Button>
                  )}
                </div>
              </li>
            );
          })}
          {invites.map((inv) => (
            <li
              key={inv.id}
              className="flex flex-wrap items-center justify-between gap-2 px-3 py-2"
            >
              <div className="min-w-0">
                <p className="truncate text-brand-navy">{inv.email}</p>
                <p className="text-neutral-muted">
                  Invited as {ROLE_LABEL[inv.role].toLowerCase()}
                </p>
              </div>
              {canManage && (
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={busy !== null}
                  onClick={() => cancelInvite(inv.id)}
                >
                  {busy === inv.id && (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  )}
                  Cancel invite
                </Button>
              )}
            </li>
          ))}
        </ul>

        {canManage && !full && (
          <form
            onSubmit={invite}
            className="flex flex-col gap-3 sm:flex-row sm:items-end"
          >
            <div className="flex-1 space-y-2">
              <Label htmlFor="inviteEmail">Invite by email</Label>
              <Input
                id="inviteEmail"
                type="email"
                required
                value={email}
                placeholder="name@company.com"
                onChange={(e) => setEmail(e.target.value)}
              />
            </div>
            {myRole === "owner" && (
              <div className="space-y-2">
                <Label htmlFor="inviteRole">Role</Label>
                <select
                  id="inviteRole"
                  value={role}
                  onChange={(e) =>
                    setRole(e.target.value as "member" | "admin")
                  }
                  className="h-10 w-full rounded-md border border-neutral-border bg-white px-2"
                >
                  <option value="member">Member</option>
                  <option value="admin">Admin (can invite)</option>
                </select>
              </div>
            )}
            <Button type="submit" disabled={busy !== null}>
              {busy === "invite" && (
                <Loader2 className="h-4 w-4 animate-spin" />
              )}
              Send invite
            </Button>
          </form>
        )}

        {lastLink && (
          <div className="flex items-center gap-2 rounded-md bg-brand-light px-3 py-2">
            <span className="min-w-0 flex-1 truncate text-brand-navy">
              {lastLink}
            </span>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                navigator.clipboard.writeText(lastLink).then(
                  () => toast.success("Link copied"),
                  () => toast.error("Couldn't copy"),
                );
              }}
            >
              <Copy className="h-3.5 w-3.5" />
              Copy link
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
