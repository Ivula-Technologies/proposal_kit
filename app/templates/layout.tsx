import Link from "next/link";

import { Button } from "@/components/ui/button";

export default function TemplatesLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col bg-neutral-bg">
      <header className="flex items-center justify-between border-b border-neutral-border bg-white px-4 py-4 sm:px-8">
        <Link href="/" className="text-lg font-bold text-brand-navy">
          Proposal<span className="text-brand-cyan">Kit</span>
        </Link>
        <nav className="flex items-center gap-2">
          <Button asChild variant="ghost" size="sm" className="hidden sm:inline-flex">
            <Link href="/templates">Free templates</Link>
          </Button>
          <Button asChild size="sm">
            <Link href="/login">Start free trial</Link>
          </Button>
        </nav>
      </header>
      <main className="flex-1">{children}</main>
      <footer className="border-t border-neutral-border py-8 text-center text-sm text-neutral-muted">
        <Link href="/" className="hover:underline">ProposalKit</Link>
        {" · "}
        <Link href="/templates" className="hover:underline">Free templates</Link>
        {" · "}
        <Link href="/privacy" className="hover:underline">Privacy</Link>
      </footer>
    </div>
  );
}
