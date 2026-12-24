"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { LogOut, User } from "lucide-react";

import { createClient } from "@/lib/supabase/client";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";

export function Navbar({
  email,
  workspaces = [],
  activeWorkspaceId,
}: {
  email: string | null;
  // Only passed when the person belongs to more than one workspace.
  workspaces?: { id: string; name: string }[];
  activeWorkspaceId?: string;
}) {
  const router = useRouter();
  const [switching, setSwitching] = useState(false);

  async function switchWorkspace(workspaceId: string) {
    setSwitching(true);
    const res = await fetch("/api/team/switch", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ workspaceId }),
    });
    setSwitching(false);
    if (!res.ok) {
      toast.error("Couldn't switch. Reload and try again.");
      return;
    }
    // Back to the list: an open proposal belongs to the old workspace.
    router.push("/dashboard");
    router.refresh();
  }

  async function handleSignOut() {
    const supabase = createClient();
    await supabase.auth.signOut();
    router.push("/login");
    router.refresh();
  }

  const initial = email?.[0]?.toUpperCase() ?? "?";

  return (
    <header className="flex h-16 shrink-0 items-center justify-between border-b border-neutral-border bg-white px-4 md:px-6">
      <div className="flex min-w-0 items-center gap-3">
        <div className="shrink-0 text-lg font-bold text-brand-navy">
          Proposal<span className="text-brand-cyan">Kit</span>
        </div>
        {workspaces.length > 1 && (
          <select
            aria-label="Workspace"
            value={activeWorkspaceId}
            disabled={switching}
            onChange={(e) => switchWorkspace(e.target.value)}
            className="min-w-0 max-w-[11rem] truncate rounded-md border border-neutral-border bg-white px-2 py-1 text-sm text-brand-navy sm:max-w-xs"
          >
            {workspaces.map((w) => (
              <option key={w.id} value={w.id}>
                {w.name}
              </option>
            ))}
          </select>
        )}
      </div>

      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon" className="rounded-full">
            <Avatar className="h-8 w-8">
              <AvatarFallback>{initial}</AvatarFallback>
            </Avatar>
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <div className="flex items-center gap-2 px-2 py-1.5 text-sm text-neutral-muted">
            <User className="h-4 w-4" />
            {email}
          </div>
          <DropdownMenuItem onClick={handleSignOut} className="text-red-600">
            <LogOut className="h-4 w-4" />
            Sign out
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </header>
  );
}
