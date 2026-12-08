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

/** What WordPress returns after saving a lead. */
export type SavedLead = {
  id: number;
  /** EVS-2026-0001 */
  reference: string;
  /** wp-admin edit screen of the lead */
  adminUrl: string;
  /** false once the day's notification cap is reached (lead is still saved) */
  notify: boolean;
};
