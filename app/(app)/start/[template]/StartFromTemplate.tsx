"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";

export function StartFromTemplate({ template }: { template: string }) {
  const router = useRouter();
  const started = useRef(false);
  const [failed, setFailed] = useState(false);

  const create = useCallback(async () => {
    setFailed(false);
    try {
      const res = await fetch("/api/proposals", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ template }),
      });
      const body = await res.json().catch(() => ({}));
      if (res.status === 403) {
        toast.error(body.error ?? "You can't create more proposals right now");
        router.replace("/settings#billing");
        return;
      }
      if (!res.ok || !body.proposal?.id) throw new Error(body.error ?? `HTTP ${res.status}`);
      router.replace(`/editor/${body.proposal.id}`);
    } catch {
      // A dropped connection or server error: let the person try again.
      setFailed(true);
    }
  }, [router, template]);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void create();
  }, [create]);

  if (failed) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-4 p-8 text-center">
        <p className="text-neutral-muted">We couldn&apos;t set up your proposal. Check your connection and try again.</p>
        <div className="flex gap-2">
          <Button onClick={() => void create()}>Try again</Button>
          <Button asChild variant="outline">
            <Link href="/dashboard">Go to dashboard</Link>
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full items-center justify-center gap-2 p-8 text-neutral-muted">
      <Loader2 className="h-5 w-5 animate-spin" />
      Setting up your proposal…
    </div>
  );
}
