"use server";

import { randomBytes } from "node:crypto";
import { headers } from "next/headers";
import { getQuoteOptions } from "@/lib/api/quote";
import {
  fallbackRecipients,
  isEmailConfigured,
  sendLeadNotification,
} from "@/lib/leads/email";
import { appendLead, isSheetsConfigured } from "@/lib/leads/sheets";
import { verifyTurnstile } from "@/lib/leads/turnstile";
import type { Lead, LeadTicket } from "@/lib/leads/types";
import { getLeadTicket, LeadRateLimitError } from "@/lib/leads/wordpress";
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
 *   2. WordPress: next reference (EVS-YYMMDD-NNN) + lead settings
 *   3. append a row to the Google Sheet (`Leads` tab)
 *   4. email the notification to EVSTAR (Gmail, or Resend as fallback)
 * The visitor sees success when the lead reached the sheet or the inbox.
 * If WordPress is down, a temporary reference is used and the email says so;
 * if the sheet fails, the email says the lead exists only in the email.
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
  const now = bangkokNow();
  const warnings: string[] = [];

  // 2. Reference + settings from WordPress
  let ticket: LeadTicket | null = null;
  if (isWordPressEnabled) {
    try {
      ticket = await getLeadTicket(ip);
    } catch (error) {
      if (error instanceof LeadRateLimitError) {
        return fail("ส่งข้อมูลบ่อยเกินไป กรุณารอสักครู่แล้วลองใหม่ หรือติดต่อเราทางโทรศัพท์/LINE");
      }
      console.error("[quote] WordPress quote-ticket failed", error);
      warnings.push("ระบบหลังบ้าน (WordPress) ไม่ตอบสนอง เลขอ้างอิงนี้เป็นเลขชั่วคราว");
    }
  }
  const reference = ticket?.reference ?? temporaryReference(now);

  // 3. Google Sheet
  const sheetId = ticket?.sheetId || process.env.QUOTE_SHEET_ID?.trim() || "";
  let saved = false;
  if (isSheetsConfigured && sheetId) {
    try {
      await appendLead(sheetId, lead, reference, now.display);
      saved = true;
    } catch (error) {
      console.error(`[quote] Google Sheet append failed (${reference})`, error);
      warnings.push(
        "บันทึกลง Google Sheet ไม่สำเร็จ ข้อมูลคำขอนี้มีอยู่ในอีเมลนี้เท่านั้น — ตรวจสอบว่าแชร์ชีตให้ service account เป็นผู้แก้ไขแล้ว",
      );
    }
  } else if (isSheetsConfigured || ticket) {
    console.warn("[quote] no Google Sheet configured — set it in WordPress → ฟอร์มขอใบเสนอราคา");
    warnings.push("ยังไม่ได้ตั้งค่า Google Sheet ข้อมูลคำขอนี้มีอยู่ในอีเมลนี้เท่านั้น");
  }

  // 4. Notification email
  const to = ticket?.notifyTo.length ? ticket.notifyTo : fallbackRecipients;
  let emailed = false;
  if (isEmailConfigured && to.length > 0) {
    try {
      await sendLeadNotification(lead, {
        to,
        reference,
        submittedAt: now.display,
        sheetUrl: saved ? (ticket?.sheetUrl || sheetUrlFor(sheetId)) : undefined,
        warnings,
      });
      emailed = true;
    } catch (error) {
      console.error(`[quote] notification email failed (${reference})`, error);
    }
  } else {
    console.warn("[quote] email not sent — set GMAIL_USER + GMAIL_APP_PASSWORD and the notification emails");
  }

  if (!saved && !emailed) {
    // Local development with nothing configured: log and carry on
    if (!isWordPressEnabled && !isSheetsConfigured && !isEmailConfigured) {
      console.info("[quote] new lead (dev, not stored)", reference, lead);
      return { status: "success", errors: {}, reference };
    }
    return fail("ส่งข้อมูลไม่สำเร็จ กรุณาลองใหม่ หรือติดต่อเราทางโทรศัพท์/LINE");
  }

  return { status: "success", errors: {}, reference };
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

/** Current time in Bangkok: "2026-12-09 18:40" and parts for references. */
function bangkokNow() {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: "Asia/Bangkok",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(new Date())
      .map((p) => [p.type, p.value]),
  ) as Record<string, string>;
  return {
    ymd: `${parts.year.slice(2)}${parts.month}${parts.day}`,
    hm: `${parts.hour}${parts.minute}`,
    display: `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}`,
  };
}

/** When WordPress can't hand out a number: EVS-261209-1840K7 (time + 2 random characters). */
function temporaryReference(now: ReturnType<typeof bangkokNow>) {
  const suffix = randomBytes(2).toString("hex").slice(0, 2).toUpperCase();
  return `EVS-${now.ymd}-${now.hm}${suffix}`;
}

const sheetUrlFor = (id: string) => (id ? `https://docs.google.com/spreadsheets/d/${id}/edit` : undefined);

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
