/** A validated quote request, with the labels the visitor saw. */
export type Lead = {
  intent: string;
  intentLabel: string;
  propertyType: string;
  propertyTypeLabel: string;
  meterSize: string;
  meterSizeLabel: string;
  model: string;
  modelLabel: string;
  name: string;
  phone: string;
  email: string;
  lineId: string;
  area: string;
  note: string;
};

/** What WordPress returns for each submission: the next reference + where to send the lead. */
export type LeadTicket = {
  /** EVS-261209-001 — daily sequence, Asia/Bangkok */
  reference: string;
  /** Google Sheet ID from the admin-only settings ("" when not set) */
  sheetId: string;
  sheetUrl: string;
  /** Notification recipients from the admin-only settings */
  notifyTo: string[];
};
