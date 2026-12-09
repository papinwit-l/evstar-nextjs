import type { LeadTicket } from "@/lib/leads/types";

/**
 * Asks WordPress (evstar-core) for the next reference number and the lead
 * settings, in one call:
 *
 *   POST {WordPress}/wp-json/evstar/v1/quote-ticket
 *   x-evstar-lead-secret: <LEAD_SECRET>   (= EVSTAR_LEAD_SECRET in wp-config.php)
 *
 * The WordPress URL comes from WORDPRESS_GRAPHQL_URL (…/graphql → …/wp-json/…).
 * Server-only: the secret never reaches the browser, and the settings (sheet,
 * notification emails) are not in the public GraphQL API.
 */

const graphqlUrl = process.env.WORDPRESS_GRAPHQL_URL;

const ticketEndpoint = graphqlUrl
  ? `${graphqlUrl.replace(/\/graphql\/?$/, "")}/wp-json/evstar/v1/quote-ticket`
  : null;

/** The visitor sent too many requests (WordPress answered 429). */
export class LeadRateLimitError extends Error {
  constructor() {
    super("Too many quote requests from this visitor");
    this.name = "LeadRateLimitError";
  }
}

export async function getLeadTicket(ip: string): Promise<LeadTicket> {
  const secret = process.env.LEAD_SECRET;
  if (!ticketEndpoint) throw new Error("WORDPRESS_GRAPHQL_URL is not set");
  if (!secret) throw new Error("LEAD_SECRET is not set");

  const res = await fetch(ticketEndpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-evstar-lead-secret": secret,
    },
    // ip: only for WordPress's per-visitor rate limit; it is not stored
    body: JSON.stringify({ ip }),
    cache: "no-store",
    signal: AbortSignal.timeout(8_000),
  });

  if (res.status === 429) throw new LeadRateLimitError();
  if (!res.ok) {
    const detail = (await res.text()).slice(0, 300);
    throw new Error(`WordPress quote-ticket responded ${res.status}: ${detail}`);
  }

  const data = (await res.json()) as Partial<LeadTicket>;
  if (typeof data.reference !== "string" || !data.reference) {
    throw new Error("WordPress quote-ticket returned no reference");
  }

  return {
    reference: data.reference,
    sheetId: typeof data.sheetId === "string" ? data.sheetId : "",
    sheetUrl: typeof data.sheetUrl === "string" ? data.sheetUrl : "",
    notifyTo: Array.isArray(data.notifyTo)
      ? data.notifyTo.filter((e): e is string => typeof e === "string" && e.includes("@"))
      : [],
  };
}
