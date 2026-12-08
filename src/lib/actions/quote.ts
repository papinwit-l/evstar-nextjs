"use server";

import { headers } from "next/headers";
import { getQuoteOptions } from "@/lib/api/quote";
import { isEmailConfigured, sendLeadNotification } from "@/lib/leads/email";
import { verifyTurnstile } from "@/lib/leads/turnstile";
import type { Lead, SavedLead } from "@/lib/leads/types";
import { LeadRateLimitError, saveLead } from "@/lib/leads/wordpress";
import {
  HONEYPOT_FIELD,
  intents,
  pickQuoteValues,
  propertyTypes,
  TURNSTILE_RESPONSE_FIELD,
  validateQuote,
  type QuoteFormState,
  type QuoteValues,
} from "@/lib/quote";
import { isWordPressEnabled } from "@/lib/wp/client";

/**
 * Handles a quote request:
 *   1. honeypot + Turnstile + validation
 *   2. save the lead in WordPress (→ reference EVS-YYYY-NNNN)
 *   3. email the notification to EVSTAR (Resend)
 * Saving comes first, so a failed email never loses a lead. The visitor sees
 * success when at least one of the two worked.
 */
export async function submitQuote(
  prev: QuoteFormState,
  form: FormData,
): Promise<QuoteFormState> {
  const attempt = (prev.attempt ?? 0) + 1;
  const values = pickQuoteValues(form);
  const fail = (message: string, errors: QuoteFormState["errors"] = {}): QuoteFormState => ({
    status: "error",
    errors,
    message,
    values,
    attempt,
  });

  // Bots fill every field; people never see this one
  if (String(form.get(HONEYPOT_FIELD) ?? "")) {
    return { status: "success", errors: {} };
  }

  // Same lists the form showed: an unpublished model no longer validates
  const options = await getQuoteOptions();
  const errors = validateQuote(form, options);
  if (Object.keys(errors).length > 0) {
    return fail("กรุณาตรวจสอบข้อมูลที่กรอก", errors);
  }

  const ip = await visitorIp();
  const token = String(form.get(TURNSTILE_RESPONSE_FIELD) ?? "");
  if (!(await verifyTurnstile(token, ip))) {
    return fail("ยืนยันตัวตนไม่สำเร็จ กรุณาลองกดส่งอีกครั้ง");
  }

  const lead = toLead(values, options);

  let saved: SavedLead | null = null;
  let saveFailed = false;
  if (isWordPressEnabled) {
    try {
      saved = await saveLead(lead, ip);
    } catch (error) {
      if (error instanceof LeadRateLimitError) {
        return fail("ส่งข้อมูลบ่อยเกินไป กรุณารอสักครู่แล้วลองใหม่ หรือติดต่อเราทางโทรศัพท์/LINE");
      }
      console.error("[quote] saving lead failed", error);
      saveFailed = true;
    }
  }

  let emailed = false;
  if (isEmailConfigured && (saved?.notify ?? true)) {
    try {
      await sendLeadNotification(lead, { saved, saveFailed });
      emailed = true;
    } catch (error) {
      console.error(`[quote] notification email failed (${saved?.reference ?? "not saved"})`, error);
    }
  } else if (!isEmailConfigured) {
    console.warn("[quote] email not configured — set RESEND_API_KEY and QUOTE_TO_EMAIL");
  }

  if (!saved && !emailed) {
    // Local development without WordPress or Resend: log and carry on
    if (!isWordPressEnabled && !isEmailConfigured) {
      console.info("[quote] new lead (dev, not stored)", lead);
      return { status: "success", errors: {} };
    }
    return fail("ส่งข้อมูลไม่สำเร็จ กรุณาลองใหม่ หรือติดต่อเราทางโทรศัพท์/LINE");
  }

  return { status: "success", errors: {}, reference: saved?.reference };
}

/** Vercel passes the visitor's address in x-forwarded-for (first entry). */
async function visitorIp(): Promise<string> {
  const h = await headers();
  return (
    h.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    h.get("x-real-ip")?.trim() ||
    ""
  );
}

type Option = { value: string; label: string };

const labelOf = (list: readonly Option[], value = "") =>
  list.find((o) => o.value === value)?.label ?? "";

function toLead(
  values: QuoteValues,
  options: { chargerModels: Option[]; meterSizes: Option[] },
): Lead {
  const intent = values.intent === "survey" ? "survey" : "quote";
  return {
    intent,
    intentLabel: labelOf(intents, intent),
    propertyType: values.propertyType ?? "",
    propertyTypeLabel: labelOf(propertyTypes, values.propertyType),
    meterSize: values.meterSize ?? "",
    meterSizeLabel: labelOf(options.meterSizes, values.meterSize),
    model: values.model ?? "",
    modelLabel: labelOf(options.chargerModels, values.model),
    name: values.name ?? "",
    phone: values.phone ?? "",
    email: values.email ?? "",
    lineId: values.lineId ?? "",
    area: values.area ?? "",
    note: values.note ?? "",
  };
}
