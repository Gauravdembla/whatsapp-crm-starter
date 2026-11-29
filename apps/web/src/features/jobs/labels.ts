const JOB_TYPE_LABEL: Record<string, string> = {
  "contacts.import": "Contact import",
  "contacts.bulk_op": "Bulk change to contacts",
  "exports.csv": "Contacts export",
  "campaign.export_csv": "Campaign report export",
  "campaign.start": "Campaign start",
  "campaign.materialize": "Campaign send list",
  "campaign.finalize": "Campaign finish",
  "batch.reserve": "Batch reservation",
  "batch.export": "Batch export to Google Sheets",
  "sheets.sync": "Google Sheets sync",
  "templates.sync": "Template sync",
  "webinar.transition": "Webinar switch-over",
  "counts.refresh": "Contact count refresh",
  "maintenance.nightly": "Nightly clean-up",
};

/** Plain name for a job type such as `contacts.bulk_op`; unknown types are made readable rather than hidden. */
export function jobTypeLabel(type: string): string {
  const known = JOB_TYPE_LABEL[type];
  if (known) return known;
  const words = type.replace(/[._]/g, " ").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** The first line of a job's error, for tables where the full text lives one click away. */
export const firstLine = (error: string | null | undefined) => error?.split("\n")[0]?.trim() || null;
