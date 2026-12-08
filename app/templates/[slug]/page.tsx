import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { generateHTML } from "@tiptap/html/server";
import StarterKit from "@tiptap/starter-kit";
import { CheckCircle2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { PLANS } from "@/lib/billing";
import { TEMPLATE_PAGES, previewContent, templatePage } from "@/lib/template-pages";

type Props = { params: Promise<{ slug: string }> };

export function generateStaticParams() {
  return TEMPLATE_PAGES.map((page) => ({ slug: page.slug }));
}

export const dynamicParams = false;

export async function generateMetadata(props: Props): Promise<Metadata> {
  const found = templatePage((await props.params).slug);
  if (!found) return {};
  const { page } = found;
  return {
    title: page.metaTitle,
    description: page.metaDescription,
    alternates: { canonical: `/templates/${page.slug}` },
    openGraph: { title: page.metaTitle, description: page.metaDescription, type: "article" },
  };
}

export default async function TemplatePageView(props: Props) {
  const found = templatePage((await props.params).slug);
  if (!found) notFound();
  const { page, template } = found;

  // Built-in content only (no user input), rendered once at build time.
  const html = generateHTML(previewContent(template.content), [StarterKit]);
  // Signed-out visitors are sent to sign in first and land back here.
  const start = `/start/${template.key}`;
  const others = TEMPLATE_PAGES.filter((p) => p.slug !== page.slug);

  const faq = {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: [
      {
        "@type": "Question",
        name: `Is this ${page.heading.toLowerCase()} free?`,
        acceptedAnswer: {
          "@type": "Answer",
          text: "Yes. You can read and copy the whole template for free. ProposalKit's 14-day free trial lets you send it as a link your client signs online, with no card needed.",
        },
      },
      {
        "@type": "Question",
        name: "Can my client sign it online?",
        acceptedAnswer: {
          "@type": "Answer",
          text: "Yes. In ProposalKit your client opens one link, signs with a finger or a typed name, and pays the deposit by card. Both of you get a signed PDF by email.",
        },
      },
    ],
  };

  return (
    <div className="mx-auto max-w-5xl px-4 py-10 sm:py-14">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(faq) }} />
      <nav className="text-sm text-neutral-muted">
        <Link href="/templates" className="hover:underline">Free templates</Link> / {page.heading}
      </nav>
      <h1 className="mt-3 text-3xl font-bold text-brand-navy sm:text-4xl">{page.heading}</h1>
      <p className="mt-3 max-w-3xl text-neutral-muted">{page.intro}</p>

      <div className="mt-6 flex flex-col gap-3 sm:flex-row">
        <Button asChild size="lg">
          <Link href={start}>Send this as a signable link</Link>
        </Button>
        <Button asChild size="lg" variant="outline">
          <a href="#template">Read the template</a>
        </Button>
      </div>
      <p className="mt-2 text-xs text-neutral-muted">
        14-day free trial, no card. Then {PLANS.solo.priceLabel} or {PLANS.pro.priceLabel}.
      </p>

      <div className="mt-10 grid gap-8 lg:grid-cols-[1fr_18rem]">
        <article
          id="template"
          className="prose prose-sm max-w-none rounded-lg border border-neutral-border bg-white p-6 sm:p-8 prose-headings:text-brand-navy"
        >
          <p className="text-xs uppercase tracking-wide text-neutral-muted">Template · fill in the [brackets]</p>
          <div dangerouslySetInnerHTML={{ __html: html }} />
        </article>

        <aside className="space-y-6">
          <section className="rounded-lg border border-neutral-border bg-white p-5">
            <h2 className="font-semibold text-brand-navy">Who it&apos;s for</h2>
            <ul className="mt-3 space-y-2 text-sm text-neutral-muted">
              {page.forWho.map((line) => (
                <li key={line} className="flex gap-2">
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-brand-cyan" />
                  {line}
                </li>
              ))}
            </ul>
          </section>
          <section className="rounded-lg border border-neutral-border bg-white p-5">
            <h2 className="font-semibold text-brand-navy">Tips to win the work</h2>
            <ul className="mt-3 list-disc space-y-2 pl-4 text-sm text-neutral-muted">
              {page.tips.map((tip) => (
                <li key={tip}>{tip}</li>
              ))}
            </ul>
          </section>
          <section className="rounded-lg bg-brand-navy p-5 text-white">
            <h2 className="font-semibold">Get it signed and paid</h2>
            <p className="mt-2 text-sm text-white/80">
              Send this template as one link. You&apos;re emailed when your client opens it, they sign on any device,
              and the deposit goes straight to your bank.
            </p>
            <Button asChild className="mt-4 w-full bg-brand-cyan text-brand-navy hover:bg-brand-cyan/90">
              <Link href={start}>Start free, use this template</Link>
            </Button>
          </section>
        </aside>
      </div>

      <section className="mt-14">
        <h2 className="text-lg font-semibold text-brand-navy">More free templates</h2>
        <ul className="mt-3 flex flex-wrap gap-2">
          {others.map((other) => (
            <li key={other.slug}>
              <Link
                href={`/templates/${other.slug}`}
                className="inline-block rounded-full border border-neutral-border bg-white px-3 py-1 text-sm text-brand-navy hover:bg-brand-light"
              >
                {other.heading}
              </Link>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
