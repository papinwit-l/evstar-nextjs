import { createSign } from "node:crypto";
import type { Lead } from "@/lib/leads/types";

/**
 * Appends quote requests to a Google Sheet with a service account.
 *
 *   GOOGLE_SERVICE_ACCOUNT_KEY  the service account's JSON key — either the
 *                               JSON itself or base64 of it (easier in .env:
 *                               `base64 -w0 key.json` in Git Bash)
 *
 * The sheet must be shared with the service account's email as Editor.
 * On first use the `Leads` tab is created with a header row and a status
 * dropdown. The website only ever appends rows, so staff can work in the
 * sheet (status, notes, sorting, extra columns on the right) freely.
 *
 * Plain REST + a self-signed JWT: no Google SDK in the bundle.
 */

export const LEADS_TAB = "Leads";

export const LEAD_STATUSES = ["ใหม่", "ติดต่อแล้ว", "เสนอราคาแล้ว", "ปิดการขาย", "ไม่สนใจ"];

const HEADER = [
  "เลขอ้างอิง",
  "วันที่ส่ง",
  "สถานะ",
  "ชื่อผู้ติดต่อ",
  "เบอร์โทร",
  "อีเมล",
  "LINE ID",
  "พื้นที่ติดตั้ง",
  "ประเภทคำขอ",
  "สถานที่ติดตั้ง",
  "ขนาดมิเตอร์",
  "รุ่นที่สนใจ",
  "รายละเอียดเพิ่มเติม",
  "บันทึกภายใน",
];
const STATUS_COLUMN = 2; // C, zero-based

const API = "https://sheets.googleapis.com/v4/spreadsheets";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const SCOPE = "https://www.googleapis.com/auth/spreadsheets";

type ServiceAccount = { client_email: string; private_key: string };

function loadServiceAccount(): ServiceAccount | null {
  const raw = process.env.GOOGLE_SERVICE_ACCOUNT_KEY?.trim();
  if (!raw) return null;
  const json = raw.startsWith("{") ? raw : Buffer.from(raw, "base64").toString("utf8");
  const parsed = JSON.parse(json) as Partial<ServiceAccount>;
  if (!parsed.client_email || !parsed.private_key) {
    throw new Error("GOOGLE_SERVICE_ACCOUNT_KEY has no client_email/private_key");
  }
  return {
    client_email: parsed.client_email,
    // Keys pasted into env vars often carry literal "\n"
    private_key: parsed.private_key.replace(/\\n/g, "\n"),
  };
}

export const isSheetsConfigured = Boolean(process.env.GOOGLE_SERVICE_ACCOUNT_KEY?.trim());

/* --- Auth --------------------------------------------------------------- */

let cachedToken: { value: string; expiresAt: number } | null = null;

const base64url = (input: string | Buffer) => Buffer.from(input).toString("base64url");

async function accessToken(): Promise<string> {
  if (cachedToken && cachedToken.expiresAt > Date.now() + 60_000) return cachedToken.value;

  const account = loadServiceAccount();
  if (!account) throw new Error("GOOGLE_SERVICE_ACCOUNT_KEY is not set");

  const now = Math.floor(Date.now() / 1000);
  const header = base64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claims = base64url(
    JSON.stringify({
      iss: account.client_email,
      scope: SCOPE,
      aud: TOKEN_URL,
      iat: now,
      exp: now + 3600,
    }),
  );
  const signature = createSign("RSA-SHA256")
    .update(`${header}.${claims}`)
    .sign(account.private_key, "base64url");

  const res = await fetch(TOKEN_URL, {
    method: "POST",
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: `${header}.${claims}.${signature}`,
    }),
    cache: "no-store",
    signal: AbortSignal.timeout(8_000),
  });
  if (!res.ok) {
    throw new Error(`Google token request failed ${res.status}: ${(await res.text()).slice(0, 300)}`);
  }
  const data = (await res.json()) as { access_token: string; expires_in: number };
  cachedToken = { value: data.access_token, expiresAt: Date.now() + data.expires_in * 1000 };
  return data.access_token;
}

async function sheetsFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`${API}/${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${await accessToken()}`,
      "Content-Type": "application/json",
      ...init.headers,
    },
    cache: "no-store",
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) {
    const detail = (await res.text()).slice(0, 300);
    const hint =
      res.status === 403
        ? " — is the sheet shared with the service account as Editor?"
        : res.status === 404
          ? " — check the Google Sheet URL in WordPress"
          : "";
    throw new Error(`Google Sheets ${res.status}${hint}: ${detail}`);
  }
  return (await res.json()) as T;
}

/* --- Sheet setup (once per sheet per server instance) ------------------- */

const readySheets = new Set<string>();

async function ensureLeadsTab(spreadsheetId: string) {
  if (readySheets.has(spreadsheetId)) return;

  const meta = await sheetsFetch<{ sheets: { properties: { sheetId: number; title: string } }[] }>(
    `${spreadsheetId}?fields=sheets(properties(sheetId,title))`,
  );
  let tabId = meta.sheets.find((s) => s.properties.title === LEADS_TAB)?.properties.sheetId;

  if (tabId === undefined) {
    const created = await sheetsFetch<{ replies: { addSheet: { properties: { sheetId: number } } }[] }>(
      `${spreadsheetId}:batchUpdate`,
      {
        method: "POST",
        body: JSON.stringify({
          requests: [{ addSheet: { properties: { title: LEADS_TAB, index: 0 } } }],
        }),
      },
    );
    tabId = created.replies[0].addSheet.properties.sheetId;
  }

  const firstRow = await sheetsFetch<{ values?: string[][] }>(
    `${spreadsheetId}/values/${encodeURIComponent(`${LEADS_TAB}!A1:A1`)}`,
  );

  // Empty tab (new, or created by hand): write the header and set it up for staff
  if (!firstRow.values?.[0]?.[0]) {
    await sheetsFetch(
      `${spreadsheetId}/values/${encodeURIComponent(`${LEADS_TAB}!A1`)}?valueInputOption=RAW`,
      { method: "PUT", body: JSON.stringify({ values: [HEADER] }) },
    );
    await sheetsFetch(`${spreadsheetId}:batchUpdate`, {
      method: "POST",
      body: JSON.stringify({
        requests: [
          {
            updateSheetProperties: {
              properties: { sheetId: tabId, gridProperties: { frozenRowCount: 1 } },
              fields: "gridProperties.frozenRowCount",
            },
          },
          {
            repeatCell: {
              range: { sheetId: tabId, startRowIndex: 0, endRowIndex: 1 },
              cell: {
                userEnteredFormat: {
                  textFormat: { bold: true },
                  backgroundColor: { red: 0.99, green: 0.94, blue: 0.8 },
                },
              },
              fields: "userEnteredFormat(textFormat,backgroundColor)",
            },
          },
          {
            setDataValidation: {
              range: {
                sheetId: tabId,
                startRowIndex: 1,
                startColumnIndex: STATUS_COLUMN,
                endColumnIndex: STATUS_COLUMN + 1,
              },
              rule: {
                condition: {
                  type: "ONE_OF_LIST",
                  values: LEAD_STATUSES.map((userEnteredValue) => ({ userEnteredValue })),
                },
                showCustomUi: true,
                strict: false,
              },
            },
          },
        ],
      }),
    });
  }

  readySheets.add(spreadsheetId);
}

/* --- Append ------------------------------------------------------------- */

export async function appendLead(
  spreadsheetId: string,
  lead: Lead,
  reference: string,
  submittedAt: string,
): Promise<void> {
  await ensureLeadsTab(spreadsheetId);

  const row = [
    reference,
    submittedAt,
    LEAD_STATUSES[0],
    lead.name,
    lead.phone,
    lead.email,
    lead.lineId,
    lead.area,
    lead.intentLabel,
    lead.propertyTypeLabel,
    lead.meterSizeLabel,
    lead.modelLabel,
    lead.note,
    "",
  ];

  // RAW: stored exactly as typed — phone keeps its leading 0, and text starting
  // with "=" stays text instead of becoming a formula.
  await sheetsFetch(
    `${spreadsheetId}/values/${encodeURIComponent(`${LEADS_TAB}!A:A`)}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`,
    { method: "POST", body: JSON.stringify({ values: [row] }) },
  );
}
