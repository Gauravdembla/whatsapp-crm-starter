import { format } from "date-fns";
import { TZDate } from "@date-fns/tz";
import { APP_TIMEZONE } from "@/lib/format/date";
import type { Audience, CampaignDto, CreateCampaignBody, HeaderParam, PatchCampaignBody } from "@/features/campaigns/types";
import type { AudienceDefinition } from "@/features/audience/types";
import { dailySendAudience, emptyAudience, summarise, withDefaults } from "@/features/audience/state";
import type { TemplateDto } from "@/features/connections/types";

export const STEPS = ["audience", "connection", "template", "variables", "preview", "schedule"] as const;
export type Step = (typeof STEPS)[number];
export const STEP_LABELS: Record<Step, string> = { audience: "Audience", connection: "Connection", template: "Template", variables: "Variables", preview: "Preview", schedule: "Schedule" };

export type AudienceMode = "audience" | "batch" | "phones" | "locked";
export type MediaKind = "image" | "video" | "document";

export interface WizardState {
  campaignId: string | null;
  name: string;
  audienceMode: AudienceMode;
  /** The reusable audience definition, shared with batch runs and the preview endpoint. */
  audience: Required<AudienceDefinition>;
  batchId: string | null;
  phonesText: string;
  /** Audience carried over unchanged for `contact_ids` / `parent_failed` campaigns. */
  lockedAudience: Audience | null;
  connectionId: string | null;
  templateId: string | null;
  bodyParams: string[];
  namedParams: Record<string, string>;
  headerText: string;
  headerMedia: { link: string; filename: string };
  buttonParams: Record<number, string>;
  scheduleType: "immediate" | "scheduled";
  /** `datetime-local` value interpreted in IST. */
  scheduledAtLocal: string;
}

export const initialState = (): WizardState => ({
  campaignId: null, name: "", audienceMode: "audience", audience: dailySendAudience(50_000), batchId: null, phonesText: "", lockedAudience: null,
  connectionId: null, templateId: null, bodyParams: [], namedParams: {}, headerText: "", headerMedia: { link: "", filename: "" }, buttonParams: {},
  scheduleType: "immediate", scheduledAtLocal: "",
});

export function istToIso(local: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(local);
  if (!m) return null;
  const [, y, mo, d, h, mi] = m;
  return new TZDate(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), 0, APP_TIMEZONE).toISOString();
}

export function isoToIst(iso: string | null | undefined): string {
  if (!iso) return "";
  return format(new TZDate(iso, APP_TIMEZONE), "yyyy-MM-dd'T'HH:mm");
}

export interface ParsedPhone { phone: string; name?: string; email?: string }

/** One recipient per line: `phone`, `phone,name` or `phone,name,email` (tabs and semicolons also split). */
export function parsePhones(text: string): ParsedPhone[] {
  const seen = new Set<string>();
  const out: ParsedPhone[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const [phone = "", name, email] = line.split(/[,;\t]/).map((s) => s.trim());
    const digits = phone.replace(/[^\d+]/g, "");
    if (digits.replace(/\D/g, "").length < 6 || seen.has(digits)) continue;
    seen.add(digits);
    out.push({ phone: digits, ...(name ? { name } : {}), ...(email ? { email } : {}) });
  }
  return out;
}

export const audienceHasSource = (a: Required<AudienceDefinition>): boolean =>
  a.include.allFresh === true || a.include.filter != null ||
  [a.include.leadSources, a.include.campaignIds, a.include.batchLabels, a.include.tags, a.include.contactIds, a.include.phones]
    .some((v) => (v ?? []).length > 0);

export function buildAudience(s: WizardState): Audience | null {
  switch (s.audienceMode) {
    case "audience": return audienceHasSource(s.audience) && !(s.audience.topUp && s.audience.limit === null) ? { type: "audience", audience: s.audience } : null;
    case "batch": return s.batchId ? { type: "batch", batchId: s.batchId } : null;
    case "phones": { const phones = parsePhones(s.phonesText); return phones.length ? { type: "phones", phones } : null; }
    case "locked": return s.lockedAudience;
  }
}

export function audienceSummary(s: WizardState): string {
  switch (s.audienceMode) {
    case "audience": return summarise(s.audience);
    case "batch": return s.batchId ? "Batch" : "No batch chosen";
    case "phones": return `${parsePhones(s.phonesText).length} pasted numbers`;
    case "locked": return s.lockedAudience?.type === "parent_failed" ? "Failed recipients of parent" : "Fixed contact list";
  }
}

export function namedParamKeys(t: TemplateDto | undefined): string[] {
  if (!t || t.paramStyle !== "named") return [];
  return [...new Set([...(t.bodyText ?? "").matchAll(/\{\{\s*([A-Za-z_]\w*)\s*\}\}/g)].map((m) => m[1] as string))];
}

export function buildHeaderParam(s: WizardState, t: TemplateDto | undefined): HeaderParam | null {
  if (!t) return null;
  const f = t.headerFormat.toUpperCase();
  if (f === "TEXT") return t.headerParamCount > 0 && s.headerText.trim() ? { kind: "text", text: s.headerText.trim() } : null;
  if (f === "IMAGE" || f === "VIDEO" || f === "DOCUMENT") {
    if (!s.headerMedia.link.trim()) return null;
    const kind = f.toLowerCase() as MediaKind;
    return { kind, link: s.headerMedia.link.trim(), ...(kind === "document" && s.headerMedia.filename.trim() ? { filename: s.headerMedia.filename.trim() } : {}) };
  }
  return null;
}

export function buildParams(s: WizardState, t: TemplateDto | undefined): Pick<CreateCampaignBody, "bodyParams" | "headerParam" | "buttonParams"> {
  const named = namedParamKeys(t);
  const bodyParams = named.length ? Object.fromEntries(named.map((k) => [k, s.namedParams[k] ?? ""])) : s.bodyParams.slice(0, t?.bodyParamCount ?? s.bodyParams.length);
  const buttonParams = (t?.buttons ?? []).filter((b) => b.has_param).map((b) => ({ index: b.index, value: s.buttonParams[b.index] ?? "" })).filter((b) => b.value.trim());
  return { bodyParams, headerParam: buildHeaderParam(s, t), buttonParams };
}

/** Which required inputs are still empty on the Variables step. */
export function missingVariables(s: WizardState, t: TemplateDto | undefined): string[] {
  if (!t) return ["template"];
  const out: string[] = [];
  const named = namedParamKeys(t);
  if (named.length) named.forEach((k) => { if (!(s.namedParams[k] ?? "").trim()) out.push(`{{${k}}}`); });
  else for (let i = 0; i < t.bodyParamCount; i++) if (!(s.bodyParams[i] ?? "").trim()) out.push(`body {{${i + 1}}}`);
  const f = t.headerFormat.toUpperCase();
  if (f === "TEXT" && t.headerParamCount > 0 && !s.headerText.trim()) out.push("header text");
  if ((f === "IMAGE" || f === "VIDEO" || f === "DOCUMENT") && !s.headerMedia.link.trim()) out.push(`header ${f.toLowerCase()} URL`);
  t.buttons.filter((b) => b.has_param).forEach((b) => { if (!(s.buttonParams[b.index] ?? "").trim()) out.push(`button ${b.index + 1}`); });
  return out;
}

export function toCreateBody(s: WizardState, t: TemplateDto | undefined): CreateCampaignBody | null {
  const audience = buildAudience(s);
  if (!audience || !s.connectionId || !s.templateId || !s.name.trim()) return null;
  return {
    name: s.name.trim(), connectionId: s.connectionId, templateId: s.templateId, audience, ...buildParams(s, t),
    scheduleType: s.scheduleType, scheduledAt: s.scheduleType === "scheduled" ? istToIso(s.scheduledAtLocal) : null, submit: false,
  };
}

export function toPatchBody(s: WizardState, t: TemplateDto | undefined): PatchCampaignBody {
  const audience = s.audienceMode === "locked" ? undefined : buildAudience(s) ?? undefined;
  return {
    name: s.name.trim(), ...(s.templateId ? { templateId: s.templateId } : {}), ...(audience ? { audience } : {}), ...buildParams(s, t),
    scheduleType: s.scheduleType, scheduledAt: s.scheduleType === "scheduled" ? istToIso(s.scheduledAtLocal) : null,
  };
}

/** Prefills the wizard from an existing campaign (edit) or from a source campaign (duplicate). */
export function fromCampaign(c: CampaignDto, mode: "edit" | "duplicate"): WizardState {
  const s = initialState();
  const ref = c.audienceRef as Record<string, unknown>;
  s.campaignId = mode === "edit" ? c.id : null;
  s.name = mode === "edit" ? c.name : `${c.name} (copy)`;
  s.connectionId = c.connectionId;
  s.templateId = c.templateId;
  switch (c.audienceType) {
    case "audience": s.audienceMode = "audience"; s.audience = withDefaults(ref.audience as AudienceDefinition | undefined); break;
    case "batch": s.audienceMode = "batch"; s.batchId = (ref.batchId as string | undefined) ?? c.batchId; break;
    case "phones": s.audienceMode = "phones"; s.phonesText = ((ref.phones as { phone: string; name?: string; email?: string }[] | undefined) ?? []).map((p) => [p.phone, p.name, p.email].filter(Boolean).join(",")).join("\n"); break;
    // Campaigns created before the builder: carry their shape forward as an audience definition.
    case "all_fresh": s.audienceMode = "audience"; s.audience = { ...emptyAudience(Number(ref.count ?? 0) || null), include: { ...emptyAudience().include, allFresh: true } }; break;
    case "filter": s.audienceMode = "audience"; s.audience = { ...emptyAudience(), include: { ...emptyAudience().include, filter: (ref.filter as { where: never } | undefined) ?? null } }; break;
    case "contact_ids": s.audienceMode = "locked"; s.lockedAudience = { type: "contact_ids", contactIds: (ref.contactIds as string[] | undefined) ?? [] }; break;
    case "parent_failed": s.audienceMode = "locked"; s.lockedAudience = { type: "parent_failed", parentCampaignId: ref.parentCampaignId as string, ...(ref.errorCodes ? { errorCodes: ref.errorCodes as number[] } : {}) }; break;
  }
  if (Array.isArray(c.bodyParams)) s.bodyParams = c.bodyParams.map(String);
  else if (c.bodyParams && typeof c.bodyParams === "object") s.namedParams = Object.fromEntries(Object.entries(c.bodyParams as Record<string, unknown>).map(([k, v]) => [k, String(v)]));
  const h = c.headerParam as { kind?: string; text?: string; link?: string; filename?: string } | null;
  if (h?.kind === "text") s.headerText = h.text ?? "";
  else if (h?.kind) s.headerMedia = { link: h.link ?? "", filename: h.filename ?? "" };
  for (const bp of c.buttonParams as { index: number; value: string }[]) s.buttonParams[bp.index] = bp.value;
  if (mode === "edit" && c.scheduleType === "scheduled") { s.scheduleType = "scheduled"; s.scheduledAtLocal = isoToIst(c.scheduledAt); }
  return s;
}
