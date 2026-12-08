"use client";

import Script from "next/script";
import { useEffect, useRef, useState } from "react";
import { TURNSTILE_RESPONSE_FIELD } from "@/lib/quote";

type TurnstileApi = {
  render: (container: HTMLElement, options: Record<string, unknown>) => string;
  remove: (widgetId: string) => void;
};

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

/**
 * Cloudflare Turnstile widget. It adds a hidden `cf-turnstile-response`
 * input to the surrounding form, which the server action verifies.
 * Rendered explicitly so it also works after client-side navigation and when
 * the form remounts after an error (tokens are single-use).
 */
export function Turnstile({ siteKey }: { siteKey: string }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    const container = containerRef.current;
    const api = window.turnstile;
    if (!container || !api) return;

    const widgetId = api.render(container, {
      sitekey: siteKey,
      language: "th",
      "response-field-name": TURNSTILE_RESPONSE_FIELD,
    });
    return () => api.remove(widgetId);
  }, [loaded, siteKey]);

  return (
    <>
      <Script
        src="https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit"
        strategy="afterInteractive"
        onReady={() => setLoaded(true)}
      />
      <div ref={containerRef} className="min-h-[65px]" />
    </>
  );
}
