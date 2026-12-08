import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, FileText } from "lucide-react";

import { templatePages } from "@/lib/template-pages";

export const metadata: Metadata = {
  title: "Free proposal and contract templates for freelancers",
  description:
    "Free proposal templates for consulting, design, web development and monthly retainers, plus a plain-English service agreement and NDA. Read them free, or send one as a link your client signs and pays on.",
  alternates: { canonical: "/templates" },
};

export default function TemplatesIndex() {
  const pages = templatePages();
  return (
    <div className="mx-auto max-w-4xl px-4 py-12 sm:py-16">
      <h1 className="text-3xl font-bold text-brand-navy sm:text-4xl">
        Free proposal and contract templates for freelancers
      </h1>
      <p className="mt-3 max-w-2xl text-neutral-muted">
        Each template is complete: scope, pricing, deposit and terms, written in plain English. Read and copy them for
        free. Or send one as a single link: your client reads it, signs on their phone and pays the deposit, and you
        both get a signed PDF.
      </p>
      <div className="mt-10 grid gap-4 sm:grid-cols-2">
        {pages.map(({ page, template }) => (
          <Link
            key={page.slug}
            href={`/templates/${page.slug}`}
            className="group rounded-lg border border-neutral-border bg-white p-5 transition-shadow hover:shadow-md"
          >
            <FileText className="h-6 w-6 text-brand-cyan" />
            <h2 className="mt-3 font-semibold text-brand-navy">{page.heading}</h2>
            <p className="mt-1 text-sm text-neutral-muted">{template.description}</p>
            <span className="mt-3 inline-flex items-center gap-1 text-sm font-medium text-brand-navy">
              Read the template
              <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
            </span>
          </Link>
        ))}
      </div>
    </div>
  );
}
