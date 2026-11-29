"use client";

import { useMemo, useState } from "react";
import { isLeadSourceGroup, leadSourceLabel } from "@aoe/shared";
import { useLeadSources } from "@/features/audience/hooks";
import { formatCount } from "@/components/stat-tile";
import { ProblemError } from "@/components/problem-error";
import { SearchablePicker, type PickerOption } from "./searchable-picker";

interface Props {
  id?: string;
  value: string[];
  onChange: (next: string[]) => void;
  enabled?: boolean;
  /** Data sets with nobody available under the current rules: shown greyed out, not tickable. */
  unavailable?: ReadonlySet<string>;
  /** Offer "GD Personal Lead" and "WhatsApp enquiries": audiences understand them, the contacts filter does not. */
  groups?: boolean;
}

/** The ~200 real lead-source values, searched server-side, with how many contacts carry each. */
export function LeadSourcePicker({ id = "lead-source-picker", value, onChange, enabled = true, unavailable, groups = false }: Props) {
  const [query, setQuery] = useState("");
  const sources = useLeadSources(query, enabled);

  const options = useMemo<PickerOption[]>(() => {
    const rows = (sources.data?.data ?? []).filter((r) => groups || !isLeadSourceGroup(r.value));
    const known = new Set(rows.map((r) => r.value));
    return [
      ...rows.map((r) => ({
        value: r.value,
        label: leadSourceLabel(r.value),
        hint: r.primaryCount ? `${formatCount(r.count)} · ${formatCount(r.primaryCount)} primary` : formatCount(r.count),
        ...(unavailable?.has(r.value) ? { disabled: true, meta: "nobody available under these rules" } : {}),
      })),
      // Keep a chosen value visible even when the current search does not return it.
      ...value.filter((v) => !known.has(v)).map((v) => ({ value: v, label: leadSourceLabel(v) })),
    ];
  }, [sources.data, value, unavailable, groups]);

  if (sources.isError) return <ProblemError error={sources.error} compact />;

  return (
    <SearchablePicker
      id={id}
      options={options}
      value={value}
      onChange={onChange}
      query={query}
      onQueryChange={setQuery}
      placeholder="Search lead sources (e.g. RDH-Organic)"
      emptyText={query ? `No lead source matches “${query}”` : "No lead sources recorded yet"}
      isLoading={sources.isPending}
      isFetching={sources.isFetching}
      footer={
        sources.data && !sources.data.countIsExact
          ? <span className="text-xs text-muted-foreground">Counting took too long; showing values without counts.</span>
          : null
      }
    />
  );
}
