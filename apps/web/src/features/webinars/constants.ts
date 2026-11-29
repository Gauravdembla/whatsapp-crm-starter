import type { TagPrefixFormat } from "@/lib/api/dto";

export const TAG_PREFIX_FORMATS: readonly TagPrefixFormat[] = ["", "ddmmyy", "ddmmmyyyy", "ddmmmmyyyy", "ddmmyy-hh:mm", "ddmmmyyyy-hh:mm", "ddmmmmyyyy-hh:mm"];

/** Example rendered for 25 Sep 2026, 7:00 pm IST. */
export const PREFIX_FORMAT_LABELS: Record<TagPrefixFormat, { label: string; example: string }> = {
  "": { label: "None", example: "no date prefix" },
  ddmmyy: { label: "DDMMYY", example: "250926" },
  ddmmmyyyy: { label: "DDMMMYYYY", example: "25SEP2026" },
  ddmmmmyyyy: { label: "DDMMMMYYYY", example: "25SEPTEMBER2026" },
  "ddmmyy-hh:mm": { label: "DDMMYY-HH:MM", example: "250926-19:00" },
  "ddmmmyyyy-hh:mm": { label: "DDMMMYYYY-HH:MM", example: "25SEP2026-19:00" },
  "ddmmmmyyyy-hh:mm": { label: "DDMMMMYYYY-HH:MM", example: "25SEPTEMBER2026-19:00" },
};

export const DEFAULT_RULE_VALUE = "__default__";
