import type { AudienceDefinition, AudienceExclude, AudienceInclude } from "./types";

export const SOURCE_KEYS = ["allFresh", "leadSources", "campaignIds", "batchLabels", "tags", "filter"] as const;
export type SourceKey = (typeof SOURCE_KEYS)[number];

export const SOURCE_LABELS: Record<SourceKey, string> = {
  allFresh: "Fresh leads",
  leadSources: "Lead sources",
  campaignIds: "Past campaigns",
  batchLabels: "Batches",
  tags: "Tags",
  filter: "Advanced filter",
};

/** Everyone who is a lead: the base the daily send counts from before any narrowing. */
export const ALL_LEADS = { where: { field: "lifecycle", op: "eq", value: "lead" } } as unknown as NonNullable<AudienceInclude["filter"]>;

export const emptyInclude = (): Required<AudienceInclude> => ({
  allFresh: false, allLeads: false, leadSources: [], leadSourceQuotas: [], campaignIds: [], batchLabels: [], tags: [], filter: null, contactIds: [], phones: [], repliedInterestedDays: null,
});

/** The three-day recency window and the customer exclusion are the defaults the owner asked for. */
export const emptyExclude = (): Required<AudienceExclude> => ({
  recentlyContactedDays: 3, cooldown: false, includeRecentlyContacted: false,
  webinarTag: null, includeAlreadyRegistered: false,
  customers: true,
  // On for every new run and campaign (the owner, 4 Oct 2026): names with smileys, digits or symbols are not sent.
  nameHasSpecialCharacters: true,
  leadSources: [], tags: [], campaignIds: [],
});

export const emptyAudience = (limit: number | null = null): Required<AudienceDefinition> => ({
  include: emptyInclude(), exclude: emptyExclude(), limit, order: "oldest_first", topUp: false,
});

/** What a new run or campaign starts as: every lead, oldest first, minus the recently messaged. */
export const dailySendAudience = (limit: number | null = null): Required<AudienceDefinition> => ({
  ...emptyAudience(limit),
  include: { ...emptyInclude(), filter: ALL_LEADS },
});

export const withDefaults = (a: AudienceDefinition | null | undefined): Required<AudienceDefinition> => ({
  include: { ...emptyInclude(), ...(a?.include ?? {}) },
  exclude: { ...emptyExclude(), ...(a?.exclude ?? {}) },
  limit: a?.limit ?? null,
  order: a?.order ?? "oldest_first",
  topUp: a?.topUp ?? false,
});

export function isSourceActive(include: AudienceInclude, key: SourceKey): boolean {
  if (key === "leadSources") return (include.leadSources ?? []).length > 0 || (include.leadSourceQuotas ?? []).length > 0;
  if (key === "allFresh") return include.allFresh === true;
  if (key === "filter") return include.filter != null;
  return (include[key] ?? []).length > 0;
}

/** A chip is "on" either because it holds values or because the operator just opened it. */
export const activeSources = (include: AudienceInclude): SourceKey[] => SOURCE_KEYS.filter((k) => isSourceActive(include, k));

export const hasSource = (a: AudienceDefinition): boolean =>
  activeSources(a.include ?? {}).length > 0 || ((a.include?.contactIds ?? []).length + (a.include?.phones ?? []).length) > 0
  || (a.include?.repliedInterestedDays ?? null) !== null;

export function summarise(a: AudienceDefinition): string {
  const parts = activeSources(a.include ?? {}).map((k) => {
    if (k === "allFresh") return "fresh leads";
    if (k === "filter") return "an advanced filter";
    const n = (a.include?.[k] ?? []).length;
    return `${n} ${SOURCE_LABELS[k].toLowerCase()}`;
  });
  const replied = a.include?.repliedInterestedDays ?? null;
  if (replied !== null) parts.push(`people who replied yes in the last ${replied} days`);
  if (!parts.length) return "No source chosen yet";
  return parts.join(" or ");
}
