"use client";

import { useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";

export function StartFromTemplate({ template }: { template: string }) {
  const router = useRouter();
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    (async () => {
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
      if (!res.ok || !body.proposal?.id) {
        toast.error("Couldn't create the proposal. Pick a template from your dashboard.");
        router.replace("/dashboard");
        return;
      }
      router.replace(`/editor/${body.proposal.id}`);
    })();
  }, [router, template]);

  return (
    <div className="flex h-full items-center justify-center gap-2 p-8 text-neutral-muted">
      <Loader2 className="h-5 w-5 animate-spin" />
      Setting up your proposal…
    </div>
  );
}
