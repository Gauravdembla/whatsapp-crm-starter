import type { CustomFieldType } from "@aoe/shared";

export const FIELD_TYPE_LABELS: Record<CustomFieldType, string> = {
  string: "Text",
  number: "Number",
  date: "Date",
  datetime: "Date & time",
  boolean: "Yes / no",
};

/** Mirrors `slugKey` from @aoe/normaliser for the live key preview; the API derives the real key. */
export function previewKey(label: string): string {
  return label
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 63);
}
