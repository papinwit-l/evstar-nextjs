import { telHref } from "@/lib/api/settings";
import type { Lead, SavedLead } from "@/lib/leads/types";

/**
 * Notification to EVSTAR staff for a new quote request, sent with Resend.
 *
 *   RESEND_API_KEY    sending-access key
 *   QUOTE_TO_EMAIL    recipients, comma-separated (kept out of the CMS on purpose)
 *   QUOTE_FROM_EMAIL  e.g. "EVSTAR Website <noreply@mail.evstarthailand.com>";
 *                     until the domain is verified, onboarding@resend.dev
 *                     (which only delivers to the Resend account's own address)
 *
 * Reply-To is the customer, so staff can answer straight from their inbox.
 * No email goes to the customer.
 */

const RESEND_URL = "https://api.resend.com/emails";
const DEFAULT_FROM = "EVSTAR Website <onboarding@resend.dev>";

export const isEmailConfigured = Boolean(
  process.env.RESEND_API_KEY && process.env.QUOTE_TO_EMAIL,
);

type NotifyOptions = {
  saved: SavedLead | null;
  /** WordPress was configured but saving failed: warn staff the lead exists only in this email */
  saveFailed: boolean;
};

export async function sendLeadNotification(
  lead: Lead,
  { saved, saveFailed }: NotifyOptions,
): Promise<void> {
  const apiKey = process.env.RESEND_API_KEY;
  const to = (process.env.QUOTE_TO_EMAIL ?? "")
    .split(",")
    .map((address) => address.trim())
    .filter(Boolean);
  if (!apiKey || to.length === 0) {
    throw new Error("RESEND_API_KEY or QUOTE_TO_EMAIL is not set");
  }

  const res = await fetch(RESEND_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      // A retry of the same lead is not sent twice
      ...(saved ? { "Idempotency-Key": `lead-${saved.reference}` } : {}),
    },
    body: JSON.stringify({
      from: process.env.QUOTE_FROM_EMAIL || DEFAULT_FROM,
      to,
      reply_to: lead.email,
      subject: subjectFor(lead, saved),
      html: renderHtml(lead, saved, saveFailed),
      text: renderText(lead, saved, saveFailed),
    }),
    cache: "no-store",
    signal: AbortSignal.timeout(10_000),
  });

  if (!res.ok) {
    const detail = (await res.text()).slice(0, 300);
    throw new Error(`Resend responded ${res.status}: ${detail}`);
  }
}

/* --- Content ------------------------------------------------------------ */

/** "ADC002 — DC Fast 120–180 kW" → "ADC002" */
const shortModel = (label: string) => label.split(" — ")[0];

function subjectFor(lead: Lead, saved: SavedLead | null) {
  const interest = lead.modelLabel ? shortModel(lead.modelLabel) : lead.propertyTypeLabel;
  const ref = saved ? `[${saved.reference}] ` : "";
  return `${ref}${lead.intentLabel}ใหม่ – ${lead.name}${interest ? ` (${interest})` : ""}`;
}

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

function renderHtml(lead: Lead, saved: SavedLead | null, saveFailed: boolean) {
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

  const warning = saveFailed
    ? `<p style="margin:0 0 20px;padding:12px 14px;border-radius:10px;background:#FDECEC;color:#8A1C1C">
        ⚠️ คำขอนี้บันทึกลงระบบหลังบ้านไม่สำเร็จ ข้อมูลมีอยู่ในอีเมลนี้เท่านั้น กรุณาเก็บอีเมลนี้ไว้
      </p>`
    : "";

  const button = saved?.adminUrl
    ? `<p style="margin:24px 0 0">
        <a href="${escape(saved.adminUrl)}" style="display:inline-block;padding:12px 22px;border-radius:999px;background:${GOLD};color:${INK};font-weight:600;text-decoration:none">เปิดดูในระบบ</a>
      </p>`
    : "";

  return `<!DOCTYPE html>
<html lang="th">
<body style="margin:0;padding:24px;background:#F5F5F7;font-family:${FONT};font-size:15px;line-height:1.6;color:${INK}">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;margin:0 auto;background:#FFFFFF;border-radius:14px;overflow:hidden">
    <tr><td style="height:6px;background:${GOLD}"></td></tr>
    <tr><td style="padding:28px 28px 32px">
      <p style="margin:0;color:${GOLD_TEXT};font-size:13px;font-weight:600">${escape(lead.intentLabel)}${saved ? ` · ${escape(saved.reference)}` : ""}</p>
      <h1 style="margin:6px 0 20px;font-size:22px;line-height:1.35">${escape(lead.name)}</h1>
      ${warning}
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

function renderText(lead: Lead, saved: SavedLead | null, saveFailed: boolean) {
  const lines = [
    `${lead.intentLabel}${saved ? ` ${saved.reference}` : ""}`,
    "",
    ...(saveFailed
      ? ["⚠️ บันทึกลงระบบหลังบ้านไม่สำเร็จ ข้อมูลมีอยู่ในอีเมลนี้เท่านั้น", ""]
      : []),
    ...rows(lead).map(([label, value]) => `${label}: ${value || "–"}`),
  ];
  if (saved?.adminUrl) lines.push("", `เปิดดูในระบบ: ${saved.adminUrl}`);
  return lines.join("\n");
}
