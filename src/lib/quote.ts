/**
 * Quote form options and validation, shared by the form and the server action.
 * With WordPress enabled, meter sizes come from ตั้งค่าเว็บไซต์ and the model
 * list from published products (see getQuoteOptions in src/lib/api/quote.ts);
 * the lists below are the fallback when WordPress is not configured.
 */

export const propertyTypes = [
  { value: "house", label: "บ้านเดี่ยว" },
  { value: "condo", label: "คอนโด" },
  { value: "factory", label: "โรงงาน" },
  { value: "office", label: "อาคารสำนักงาน" },
] as const;

export const meterSizes = [
  { value: "5-15", label: "5(15) แอมป์ 1 เฟส" },
  { value: "15-45", label: "15(45) แอมป์ 1 เฟส" },
  { value: "30-100", label: "30(100) แอมป์ 1 เฟส" },
  { value: "3phase", label: "3 เฟส" },
  { value: "unknown", label: "ไม่ทราบ / ให้ทีมงานตรวจสอบ" },
] as const;

/** Fallback model list — DC first, matching the products page */
export const chargerModels = [
  { value: "adc002", label: "ADC002 — DC Fast 120–180 kW" },
  { value: "core240", label: "Core Series 240 — DC 160–240 kW" },
  { value: "adc", label: "ADC — DC Fast 60–240 kW" },
  { value: "haipawa", label: "Haipawa-240/360 — DC 240/360 kW" },
  { value: "nuclue250a", label: "Nuclue-Verde-250A — DC Split Type" },
  { value: "coremini60", label: "Coremini 60/80 — DC 60/80 kW" },
  { value: "kern40", label: "Kern-30/40 — DC 30/40 kW" },
  { value: "bdc", label: "BDC — DC Fast" },
  { value: "ac006", label: "AC006 — AC 7–22 kW (บ้าน)" },
  { value: "ac002", label: "AC002 — AC 7–43 kW" },
  { value: "ac003", label: "AC003 (LPC) — AC ติดผนัง" },
  { value: "recommend", label: "ให้ทีมงานแนะนำ" },
] as const;

export const intents = [
  { value: "quote", label: "ขอใบเสนอราคา" },
  { value: "survey", label: "จองคิวสำรวจหน้างาน" },
] as const;

/** Values that may arrive as URL params from CTAs, e.g. /quote?model=ac006 */
export type QuoteDefaults = {
  propertyType?: string;
  model?: string;
  intent?: string;
};

export type FieldErrors = Record<string, string>;

/** Field values sent back after an error, so the form keeps what was typed */
export type QuoteValues = Partial<Record<(typeof valueFields)[number], string>>;

export type QuoteFormState = {
  status: "idle" | "success" | "error";
  errors: FieldErrors;
  /** Shown above the form when something failed outside a single field */
  message?: string;
  values?: QuoteValues;
  /** Increments per submit; the form remounts with `values` as defaults */
  attempt?: number;
  /** Lead reference from WordPress (EVS-2026-0001), shown after success */
  reference?: string;
};

/** Fields the visitor fills in (also the keys of QuoteValues) */
export const valueFields = [
  "propertyType",
  "meterSize",
  "model",
  "name",
  "phone",
  "email",
  "lineId",
  "area",
  "note",
  "intent",
] as const;

export function pickQuoteValues(form: FormData): QuoteValues {
  const values: QuoteValues = {};
  for (const key of valueFields) {
    const value = String(form.get(key) ?? "").trim();
    if (value) values[key] = value;
  }
  return values;
}

/** Hidden field bots tend to fill. A filled honeypot → pretend success, save nothing. */
export const HONEYPOT_FIELD = "website";

/** Hidden input the Turnstile widget adds to the form */
export const TURNSTILE_RESPONSE_FIELD = "cf-turnstile-response";

export const initialQuoteState: QuoteFormState = { status: "idle", errors: {} };

const isOption = (options: readonly { value: string }[], value: string) =>
  options.some((o) => o.value === value);

/** Thai mobile/landline: 9–10 digits, spaces and dashes allowed. */
const phonePattern = /^0\d{1,2}[-\s]?\d{3}[-\s]?\d{3,4}$/;

type Option = { value: string };

export type QuoteValidationOptions = {
  chargerModels: readonly Option[];
  meterSizes: readonly Option[];
};

export function validateQuote(
  form: FormData,
  options: QuoteValidationOptions = { chargerModels, meterSizes },
): FieldErrors {
  const errors: FieldErrors = {};
  const get = (key: string) => String(form.get(key) ?? "").trim();

  const propertyType = get("propertyType");
  if (!propertyType) errors.propertyType = "เลือกประเภทสถานที่ติดตั้ง";
  else if (!isOption(propertyTypes, propertyType))
    errors.propertyType = "ตัวเลือกไม่ถูกต้อง";

  const meterSize = get("meterSize");
  if (meterSize && !isOption(options.meterSizes, meterSize))
    errors.meterSize = "ตัวเลือกไม่ถูกต้อง";

  const model = get("model");
  if (model && !isOption(options.chargerModels, model))
    errors.model = "ตัวเลือกไม่ถูกต้อง";

  const name = get("name");
  if (!name) errors.name = "กรอกชื่อผู้ติดต่อ";
  else if (name.length > 100) errors.name = "ชื่อยาวเกินไป";

  const phone = get("phone");
  if (!phone) errors.phone = "กรอกเบอร์โทรศัพท์";
  else if (!phonePattern.test(phone)) errors.phone = "รูปแบบเบอร์โทรไม่ถูกต้อง";

  // Required: staff email the ใบเสนอราคา after the call
  const email = get("email");
  if (!email) errors.email = "กรอกอีเมล";
  else if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
    errors.email = "รูปแบบอีเมลไม่ถูกต้อง";

  if (get("lineId").length > 60) errors.lineId = "LINE ID ยาวเกินไป";
  if (get("area").length > 200) errors.area = "ข้อความยาวเกินไป";
  if (get("note").length > 3000) errors.note = "ข้อความยาวเกินไป (ไม่เกิน 3,000 ตัวอักษร)";

  if (!form.get("consent"))
    errors.consent = "กรุณายอมรับนโยบายความเป็นส่วนตัวก่อนส่งข้อมูล";

  return errors;
}

/** Common typos in email domains → the domain the visitor probably meant. */
const domainFixes: Record<string, string> = {
  "gmail.con": "gmail.com",
  "gmail.co": "gmail.com",
  "gmail.cm": "gmail.com",
  "gmai.com": "gmail.com",
  "gmial.com": "gmail.com",
  "gamil.com": "gmail.com",
  "gmal.com": "gmail.com",
  "gnail.com": "gmail.com",
  "hotmail.con": "hotmail.com",
  "hotmail.co": "hotmail.com",
  "hotmial.com": "hotmail.com",
  "hotmai.com": "hotmail.com",
  "hotmil.com": "hotmail.com",
  "hotamil.com": "hotmail.com",
  "outlook.con": "outlook.com",
  "outlok.com": "outlook.com",
  "outllok.com": "outlook.com",
  "yahoo.con": "yahoo.com",
  "yaho.com": "yahoo.com",
  "yahooo.com": "yahoo.com",
  "icloud.con": "icloud.com",
  "iclod.com": "icloud.com",
};

/** "somchai@gmial.com" → "somchai@gmail.com"; null when nothing looks wrong. */
export function suggestEmail(raw: string): string | null {
  const email = raw.trim();
  const at = email.lastIndexOf("@");
  if (at < 1) return null;
  const domain = email.slice(at + 1).toLowerCase();
  const fixed =
    domainFixes[domain] ?? (domain.endsWith(".con") ? `${domain.slice(0, -4)}.com` : null);
  return fixed ? `${email.slice(0, at + 1)}${fixed}` : null;
}
