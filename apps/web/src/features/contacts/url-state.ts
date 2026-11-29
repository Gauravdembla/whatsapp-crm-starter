"use client";

import { useSearchParams } from "next/navigation";
import { createParser, parseAsArrayOf, parseAsString, parseAsStringLiteral, useQueryState, useQueryStates } from "nuqs";
import { CONTACT_LIFECYCLES } from "@aoe/shared";
import { emptyFilter, isFilterNode, isGroup, type FilterGroup } from "./filter-dsl";

export const LIFECYCLE_TABS = ["all", ...CONTACT_LIFECYCLES] as const;
export type LifecycleTab = (typeof LIFECYCLE_TABS)[number];

export const SORTS = ["-created_at", "created_at", "name", "-name", "email", "-email"] as const;

const parseFilter = (v: string): FilterGroup | null => {
  try {
    const parsed: unknown = JSON.parse(v);
    if (!isFilterNode(parsed)) return null;
    return isGroup(parsed) ? parsed : { and: [parsed] };
  } catch {
    return null;
  }
};

/** Compact JSON in `?f=`; anything malformed falls back to an empty group (see `useUnreadableFilterLink`). */
const filterParser = createParser<FilterGroup>({
  parse: parseFilter,
  serialize: (v) => JSON.stringify(v),
  eq: (a, b) => JSON.stringify(a) === JSON.stringify(b),
}).withDefault(emptyFilter());

const lifecycleParser = parseAsStringLiteral(LIFECYCLE_TABS).withDefault("all");
const sortParser = parseAsStringLiteral(SORTS).withDefault("-created_at");

export function useContactsUrlState() {
  return useQueryStates(
    { lifecycle: lifecycleParser, f: filterParser, q: parseAsString.withDefault(""), ls: parseAsArrayOf(parseAsString).withDefault([]), sort: sortParser, segment: parseAsString },
    { history: "replace", clearOnDefault: true },
  );
}

/**
 * A `?f=` that is present but cannot be read — cut short when pasted into WhatsApp, or saved by an
 * older version. The page then silently shows every contact, which must never pass unnoticed.
 */
export function useUnreadableFilterLink(): boolean {
  const raw = useSearchParams().get("f");
  return raw !== null && parseFilter(raw) === null;
}

export function useLifecycleTab() {
  return useQueryState("lifecycle", lifecycleParser);
}
