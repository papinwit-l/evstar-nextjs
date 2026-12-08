import type { Lead, SavedLead } from "@/lib/leads/types";

/**
 * Saves a lead through the evstar-core endpoint:
 *
 *   POST {WordPress}/wp-json/evstar/v1/quote
 *   x-evstar-lead-secret: <LEAD_SECRET>   (= EVSTAR_LEAD_SECRET in wp-config.php)
 *
 * The WordPress URL comes from WORDPRESS_GRAPHQL_URL (…/graphql → …/wp-json/…).
 * Server-only: the secret never reaches the browser.
 */

const graphqlUrl = process.env.WORDPRESS_GRAPHQL_URL;

const leadEndpoint = graphqlUrl
  ? `${graphqlUrl.replace(/\/graphql\/?$/, "")}/wp-json/evstar/v1/quote`
  : null;

/** The visitor sent too many requests (WordPress answered 429). */
export class LeadRateLimitError extends Error {
  constructor() {
    super("Too many quote requests from this visitor");
    this.name = "LeadRateLimitError";
  }
}

export async function saveLead(lead: Lead, ip: string): Promise<SavedLead> {
  const secret = process.env.LEAD_SECRET;
  if (!leadEndpoint) throw new Error("WORDPRESS_GRAPHQL_URL is not set");
  if (!secret) throw new Error("LEAD_SECRET is not set");

  const res = await fetch(leadEndpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-evstar-lead-secret": secret,
    },
    // ip: only for WordPress's per-visitor rate limit; it is not stored
    body: JSON.stringify({ ...lead, consent: true, ip }),
    cache: "no-store",
    signal: AbortSignal.timeout(8_000),
  });

  if (res.status === 429) throw new LeadRateLimitError();
  if (!res.ok) {
    const detail = (await res.text()).slice(0, 300);
    throw new Error(`WordPress lead endpoint responded ${res.status}: ${detail}`);
  }

  const data = (await res.json()) as Partial<SavedLead>;
  if (typeof data.id !== "number" || typeof data.reference !== "string") {
    throw new Error("WordPress lead endpoint returned an unexpected response");
  }

  return {
    id: data.id,
    reference: data.reference,
    adminUrl: typeof data.adminUrl === "string" ? data.adminUrl : "",
    notify: data.notify !== false,
  };
}
