/**
 * Cloudflare Turnstile check (free). Active only when TURNSTILE_SECRET_KEY is
 * set — set NEXT_PUBLIC_TURNSTILE_SITE_KEY at the same time so the form shows
 * the widget. Without them, the honeypot and WordPress's rate limit still apply.
 */

const VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

export async function verifyTurnstile(token: string, ip: string): Promise<boolean> {
  const secret = process.env.TURNSTILE_SECRET_KEY;
  if (!secret) return true;
  if (!token) return false;

  const body = new URLSearchParams({ secret, response: token });
  if (ip) body.set("remoteip", ip);

  try {
    const res = await fetch(VERIFY_URL, {
      method: "POST",
      body,
      cache: "no-store",
      signal: AbortSignal.timeout(8_000),
    });
    const data = (await res.json()) as { success?: boolean; "error-codes"?: string[] };
    if (!data.success) console.warn("[quote] turnstile rejected", data["error-codes"]);
    return data.success === true;
  } catch (error) {
    // Cloudflare unreachable: let the request through rather than lose a lead;
    // the WordPress rate limit still applies.
    console.error("[quote] turnstile verify failed", error);
    return true;
  }
}
