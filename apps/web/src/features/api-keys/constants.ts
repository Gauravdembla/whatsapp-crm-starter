import type { ApiScope } from "@aoe/shared";

export const SCOPE_DESCRIPTIONS: Record<ApiScope, string> = {
  "contacts:read": "Read contacts, run filters and searches",
  "contacts:write": "Create and update contacts, notes and activities",
  "contacts:bulk": "Start bulk tag / edit / delete jobs",
  "suppressions:write": "Add or remove suppression (DND) entries",
  "tags:write": "Create tags and apply them to contacts",
  "custom_fields:write": "Create and edit custom-field definitions",
  "campaigns:read": "Read campaigns, recipients and reports",
  "campaigns:write": "Create, schedule and control campaigns",
  "connections:write": "Add and edit WhatsApp connections",
  "webinars:read": "Read the current webinar (legacy currentWebinar)",
  "exports:write": "Request CSV / Google Sheet exports",
  "payments:read": "Read the payment trail",
  "payments:write": "Push payments in from Razorpay, TagMango or a website",
  "usage:write": "Mark numbers as sent from a Google Sheet (Apps Script), so cooldown and the logs see it",
  all: "Everything above (equivalent to the legacy purpose “all”)",
};

export function apiKeyStatus(k: { isActive: boolean; revokedAt: string | null; expiresAt: string | null }): "active" | "inactive" | "revoked" | "expired" {
  if (k.revokedAt) return "revoked";
  if (k.expiresAt && new Date(k.expiresAt).getTime() < Date.now()) return "expired";
  return k.isActive ? "active" : "inactive";
}
