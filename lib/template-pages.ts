import type { JSONContent } from "@tiptap/core";

import { BUILT_IN_TEMPLATES, type BuiltInTemplate } from "@/lib/templates";
import { PRICING_NODE, sanitizeItems } from "@/lib/pricing";

// Public, free-to-read template pages (/templates/...). Freelancers search
// for "consulting proposal template" and land here; the page shows the whole
// template and one button to send it as a signable link. Copy is written for
// people searching, not for people already in the app.

export interface TemplatePage {
  slug: string;
  key: string;
  heading: string;
  metaTitle: string;
  metaDescription: string;
  intro: string;
  forWho: string[];
  tips: string[];
}

export const TEMPLATE_PAGES: TemplatePage[] = [
  {
    slug: "consulting-proposal-template",
    key: "consulting",
    heading: "Consulting proposal template",
    metaTitle: "Free consulting proposal template (with pricing and terms)",
    metaDescription:
      "A free consulting proposal template with scope, a pricing table, a 50% deposit and plain-English terms. Copy it, or send it as a link your client signs and pays on.",
    intro:
      "A consulting proposal has one job: get a yes from someone who already wants help. This template opens with the client's problem in their own words, lays out three clear phases, prices the work as one fixed fee with an optional add-on, and asks for a deposit to book the start date.",
    forWho: [
      "Independent consultants and fractional executives",
      "Strategy, operations, HR or finance advisors",
      "Anyone selling a fixed-fee project after a discovery call",
    ],
    tips: [
      "Send it within 24 hours of the call, while the problem still feels urgent.",
      "Quote one fixed fee. Hourly estimates invite haggling over hours.",
      "Offer one optional add-on. Clients who pick it raise your average deal without a new negotiation.",
      "Ask for 50% up front. A deposit is the clearest sign the project is real.",
    ],
  },
  {
    slug: "design-proposal-template",
    key: "design",
    heading: "Design proposal template",
    metaTitle: "Free graphic and web design proposal template",
    metaDescription:
      "A free design proposal template for brand, website and product design: scope, revision rounds, a pricing table and terms. Send it as a link your client signs online.",
    intro:
      "Design projects go wrong in the revisions, not the design. This template spells out the rounds of feedback, what each phase delivers and who owns the files, so the client knows exactly what they're buying before they sign.",
    forWho: [
      "Freelance brand, logo and graphic designers",
      "Web and UX/UI designers",
      "Small design studios sending fixed-price quotes",
    ],
    tips: [
      "Name the number of revision rounds. Two is standard; extra rounds get quoted.",
      "List the files the client gets at the end (source files, exports, brand guide).",
      "Put ownership transfer after final payment, not on signing.",
      "Show an optional add-on such as social templates or a brand guide.",
    ],
  },
  {
    slug: "web-development-proposal-template",
    key: "dev",
    heading: "Web development proposal template",
    metaTitle: "Free web development proposal template (website and app)",
    metaDescription:
      "A free web and software development proposal template with milestones, a pricing table, hosting and support add-ons and clear terms. Your client signs and pays the deposit online.",
    intro:
      "Clients buying a website or app worry about two things: what they get and when. This template breaks the build into milestones with dates, prices them in a table the client can read in seconds, and offers care plans as optional extras.",
    forWho: [
      "Freelance web developers and WordPress builders",
      "App and software developers",
      "Agencies quoting fixed-scope builds",
    ],
    tips: [
      "Tie payments to milestones the client can see, like design sign-off and launch.",
      "Say what's out of scope (content writing, photos, third-party fees).",
      "Offer hosting or monthly support as an optional line. It turns a one-off into recurring income.",
      "Set a valid-until date so old quotes don't come back at old prices.",
    ],
  },
  {
    slug: "retainer-proposal-template",
    key: "marketing",
    heading: "Monthly retainer proposal template",
    metaTitle: "Free monthly retainer proposal template (marketing, SEO, social)",
    metaDescription:
      "A free monthly retainer proposal template for marketing, SEO, social media or any ongoing service: monthly scope, pricing, notice period and terms.",
    intro:
      "A retainer sells predictability: the client gets a set amount of work every month, and you get income you can plan around. This template defines the monthly deliverables, the reporting, and how either side can end it.",
    forWho: [
      "Marketing, SEO and social media freelancers",
      "Bookkeepers, virtual assistants and ongoing support",
      "Anyone moving clients from one-off projects to monthly work",
    ],
    tips: [
      "List what's included each month in numbers (posts, hours, reports).",
      "Bill the first month up front as the deposit.",
      "Use a 30-day notice period. It protects you without scaring the client.",
      "Review results monthly in the same email, so renewing feels obvious.",
    ],
  },
  {
    slug: "freelance-service-agreement-template",
    key: "service-agreement",
    heading: "Freelance service agreement template",
    metaTitle: "Free freelance contract template (plain-English service agreement)",
    metaDescription:
      "A free, plain-English freelance service agreement covering scope, payment, revisions, ownership, confidentiality and cancellation. Send it for e-signature in one link.",
    intro:
      "Every freelance project should have a written agreement, even with clients you trust. This one is written in plain English so clients read it and sign it, instead of sending it to a lawyer and going quiet for two weeks.",
    forWho: [
      "Freelancers who send a quote by email and need a contract to go with it",
      "Consultants who want one standard agreement for every client",
      "Anyone who has been burned by scope creep or late payment",
    ],
    tips: [
      "Attach the agreement to the proposal so the client signs once.",
      "Spell out late-payment terms. It's easier to agree on them before there's a problem.",
      "Keep ownership with you until the final invoice is paid.",
      "Have a lawyer in your state review it once; then reuse it for every client.",
    ],
  },
  {
    slug: "mutual-nda-template",
    key: "nda",
    heading: "Mutual NDA template",
    metaTitle: "Free mutual NDA template for freelancers (sign online)",
    metaDescription:
      "A free, short mutual non-disclosure agreement for freelancers and clients. Both sides keep each other's information confidential. Sign it online in a minute.",
    intro:
      "Some clients won't share details until there's an NDA. This one is short, two-way and readable, so it gets signed the same day and the project conversation can start.",
    forWho: [
      "Freelancers pitching companies with sensitive data or products",
      "Consultants who need to see financials or customer lists",
      "Developers given access to code or systems",
    ],
    tips: [
      "Use a mutual NDA, not one-way. It protects your methods too.",
      "Keep the term reasonable; two to three years is common.",
      "Send it as a link so the client signs on their phone between meetings.",
      "Follow it straight away with your proposal while you have their attention.",
    ],
  },
];

export function templatePage(slug: string) {
  const page = TEMPLATE_PAGES.find((p) => p.slug === slug);
  if (!page) return null;
  const template = BUILT_IN_TEMPLATES.find((t) => t.key === page.key);
  return template ? { page, template } : null;
}

export function templatePages(): { page: TemplatePage; template: BuiltInTemplate }[] {
  return TEMPLATE_PAGES.flatMap((page) => {
    const found = templatePage(page.slug);
    return found ? [found] : [];
  });
}

/**
 * The template for reading on a public page. Pricing tables ship with $0
 * prices (the freelancer fills them in), so they read better as a list of
 * line items than as a table of zeros.
 */
export function previewContent(content: JSONContent): JSONContent {
  const walk = (node: JSONContent): JSONContent => {
    if (node.type === PRICING_NODE) {
      const items = sanitizeItems(node.attrs?.items);
      return {
        type: "bulletList",
        content: items.map((item) => ({
          type: "listItem",
          content: [
            {
              type: "paragraph",
              content: [
                { type: "text", text: item.name || "Item", marks: [{ type: "bold" }] },
                {
                  type: "text",
                  text: `${item.description ? `: ${item.description}` : ""} · [your price]${item.optional ? " (optional add-on the client can tick)" : ""}`,
                },
              ],
            },
          ],
        })),
      };
    }
    return node.content ? { ...node, content: node.content.map(walk) } : node;
  };
  return walk(content);
}
