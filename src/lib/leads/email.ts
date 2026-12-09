import nodemailer, { type Transporter } from "nodemailer";
import { telHref } from "@/lib/api/settings";
import type { Lead } from "@/lib/leads/types";

/**
 * Notification to EVSTAR staff for a new quote request.
 *
 * Sent through Gmail (SMTP + App Password) when these are set:
 *   GMAIL_USER          the sending Gmail address (TYN account)
 *   GMAIL_APP_PASSWORD  16-character App Password (Google Account → Security)
 *   QUOTE_FROM_NAME     optional display name, default "EVSTAR Website"
 * Otherwise through Resend, if RESEND_API_KEY is set (fallback, needs a
 * verified domain to deliver beyond the account's own address).
 *
 * Recipients come from WordPress (admin-only setting); QUOTE_TO_EMAIL
 * (comma-separated) is used when WordPress gives none, e.g. in development.
 *
 * Reply-To is the customer, so staff can answer straight from their inbox.
 * No email goes to the customer.
 */

const gmailUser = process.env.GMAIL_USER?.trim();
const gmailPassword = process.env.GMAIL_APP_PASSWORD?.replace(/\s+/g, ""); // Google shows it in groups of 4
const resendKey = process.env.RESEND_API_KEY?.trim();

const provider: "gmail" | "resend" | null =
  gmailUser && gmailPassword ? "gmail" : resendKey ? "resend" : null;

export const isEmailConfigured = provider !== null;

export const fallbackRecipients = (process.env.QUOTE_TO_EMAIL ?? "")
  .split(",")
  .map((address) => address.trim())
  .filter(Boolean);

export type NotifyOptions = {
  to: string[];
  reference: string;
  submittedAt: string;
  /** Link to the Google Sheet, shown as a button */
  sheetUrl?: string;
  /** Warnings shown at the top, e.g. the lead could not be saved to the sheet */
  warnings?: string[];
};

export type Notification = { subject: string; html: string; text: string };

export async function sendLeadNotification(lead: Lead, options: NotifyOptions): Promise<void> {
  if (!provider) throw new Error("Email is not configured (GMAIL_USER/GMAIL_APP_PASSWORD or RESEND_API_KEY)");
  if (options.to.length === 0) throw new Error("No notification recipients");

  const message = buildNotification(lead, options);
  const fromName = process.env.QUOTE_FROM_NAME?.trim() || "EVSTAR Website";

  if (provider === "gmail") {
    await gmailTransport().sendMail({
      from: { name: fromName, address: gmailUser! },
      to: options.to,
      replyTo: lead.email,
      subject: message.subject,
      html: message.html,
      text: message.text,
    });
    return;
  }

  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${resendKey}`,
      "Content-Type": "application/json",
      "Idempotency-Key": `lead-${options.reference}`,
    },
    body: JSON.stringify({
      from: process.env.QUOTE_FROM_EMAIL || `${fromName} <onboarding@resend.dev>`,
      to: options.to,
      reply_to: lead.email,
      subject: message.subject,
      html: message.html,
      text: message.text,
    }),
    cache: "no-store",
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) {
    throw new Error(`Resend responded ${res.status}: ${(await res.text()).slice(0, 300)}`);
  }
}

let transport: Transporter | null = null;

function gmailTransport() {
  transport ??= nodemailer.createTransport({
    host: "smtp.gmail.com",
    port: 465,
    secure: true,
    auth: { user: gmailUser, pass: gmailPassword },
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 15_000,
  });
  return transport;
}

/* --- Content ------------------------------------------------------------ */

/** "ADC002 — DC Fast Charger · 120–180 kW" → "ADC002" */
const shortModel = (label: string) => label.split(" — ")[0];

function rows(lead: Lead): [string, string][] {
  return [
    ["ชื่อผู้ติดต่อ", lead.name],
    ["เบอร์โทร", lead.phone],
    ["อีเมล", lead.email],
    ["LINE ID", lead.lineId],
    ["พื้นที่ติดตั้ง", lead.area],
    ["ประเภทคำขอ", lead.intentLabel],
    ["สถานที่ติดตั้ง", lead.propertyTypeLabel],
    ["ขนาดมิเตอร์", lead.meterSizeLabel],
    ["รุ่นที่สนใจ", lead.modelLabel],
    ["รายละเอียดเพิ่มเติม", lead.note],
  ];
}

const escape = (value: string) =>
  value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

// Thai-capable system fonts: email clients don't load Anuphan
const FONT = "Tahoma, 'Leelawadee UI', 'Sukhumvit Set', 'Noto Sans Thai', Arial, sans-serif";
const INK = "#111214";
const MUTED = "#5F6368";
const GOLD = "#E19E00";
const GOLD_TEXT = "#8F6300";

export function buildNotification(lead: Lead, options: NotifyOptions): Notification {
  const interest = lead.modelLabel ? shortModel(lead.modelLabel) : lead.propertyTypeLabel;
  const subject = `[${options.reference}] ${lead.intentLabel}ใหม่ – ${lead.name}${interest ? ` (${interest})` : ""}`;
  return { subject, html: renderHtml(lead, options), text: renderText(lead, options) };
}

function renderHtml(lead: Lead, { reference, submittedAt, sheetUrl, warnings = [] }: NotifyOptions) {
  const tableRows = rows(lead)
    .map(([label, value]) => {
      let cell = value ? escape(value).replace(/\n/g, "<br>") : "–";
      if (label === "อีเมล" && value) {
        cell = `<a href="mailto:${escape(value)}" style="color:${GOLD_TEXT}">${escape(value)}</a>`;
      }
      return `<tr>
        <td style="padding:10px 12px;border-top:1px solid #ECECEC;color:${MUTED};width:140px;vertical-align:top">${label}</td>
        <td style="padding:10px 12px;border-top:1px solid #ECECEC;color:${INK};vertical-align:top">${cell}</td>
      </tr>`;
    })
    .join("");

  const warningHtml = warnings
    .map(
      (warning) => `<p style="margin:0 0 12px;padding:12px 14px;border-radius:10px;background:#FDECEC;color:#8A1C1C">⚠️ ${escape(warning)}</p>`,
    )
    .join("");

  const button = sheetUrl
    ? `<p style="margin:24px 0 0">
        <a href="${escape(sheetUrl)}" style="display:inline-block;padding:12px 22px;border-radius:999px;background:${GOLD};color:${INK};font-weight:600;text-decoration:none">เปิด Google Sheet</a>
      </p>`
    : "";

  return `<!DOCTYPE html>
<html lang="th">
<body style="margin:0;padding:24px;background:#F5F5F7;font-family:${FONT};font-size:15px;line-height:1.6;color:${INK}">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;margin:0 auto;background:#FFFFFF;border-radius:14px;overflow:hidden">
    <tr><td style="height:6px;background:${GOLD}"></td></tr>
    <tr><td style="padding:28px 28px 32px">
      <p style="margin:0;color:${GOLD_TEXT};font-size:13px;font-weight:600">${escape(lead.intentLabel)} · ${escape(reference)}</p>
      <h1 style="margin:6px 0 4px;font-size:22px;line-height:1.35">${escape(lead.name)}</h1>
      <p style="margin:0 0 20px;color:${MUTED};font-size:13px">ส่งเมื่อ ${escape(submittedAt)}</p>
      ${warningHtml}
      <p style="margin:0 0 4px;color:${MUTED};font-size:13px">โทรกลับลูกค้า</p>
      <p style="margin:0 0 24px;font-size:24px;font-weight:700">
        <a href="${escape(telHref(lead.phone))}" style="color:${INK};text-decoration:none">${escape(lead.phone)}</a>
      </p>
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="font-size:15px">${tableRows}</table>
      ${button}
      <p style="margin:24px 0 0;color:${MUTED};font-size:13px">
        กด "ตอบกลับ" เพื่อส่งอีเมลถึงลูกค้าได้โดยตรง · ส่งจากแบบฟอร์มขอใบเสนอราคาบนเว็บไซต์
      </p>
    </td></tr>
  </table>
</body>
</html>`;
}

function renderText(lead: Lead, { reference, submittedAt, sheetUrl, warnings = [] }: NotifyOptions) {
  const lines = [
    `${lead.intentLabel} ${reference}`,
    `ส่งเมื่อ ${submittedAt}`,
    "",
    ...warnings.map((warning) => `⚠️ ${warning}`),
    ...(warnings.length ? [""] : []),
    ...rows(lead).map(([label, value]) => `${label}: ${value || "–"}`),
  ];
  if (sheetUrl) lines.push("", `Google Sheet: ${sheetUrl}`);
  return lines.join("\n");
}
