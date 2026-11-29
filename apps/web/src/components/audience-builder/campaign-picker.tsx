"use client";

import { useMemo, useState } from "react";
import { useDebounced } from "@/hooks/use-debounced";
import { useCampaignsList } from "@/features/campaigns/hooks";
import { useBatches } from "@/features/batches/hooks";
import { formatCount } from "@/components/stat-tile";
import { formatDateTime } from "@/lib/format/date";
import { ProblemError } from "@/components/problem-error";
import { SearchablePicker, type PickerOption } from "./searchable-picker";

interface Props<T extends string> {
  value: T[];
  onChange: (next: T[]) => void;
  /** Batches are only listed when their panel is open. */
  enabled?: boolean;
}

/** "10,000 from the 08 Sept campaign" in two clicks: search by name, see date and recipients. */
export function CampaignPicker({ value, onChange }: Props<string>) {
  const [query, setQuery] = useState("");
  const q = useDebounced(query.trim(), 250);
  const list = useCampaignsList({ ...(q ? { q } : {}), limit: 25 }, { poll: false });
  const labels = useLabelCache(list.data?.pages.flatMap((p) => p.data.map((c) => [c.id, c.name] as const)) ?? []);

  const options = useMemo<PickerOption[]>(() => {
    const rows = list.data?.pages.flatMap((p) => p.data) ?? [];
    const known = new Set(rows.map((c) => c.id));
    return [
      ...rows.map((c) => ({
        value: c.id,
        label: c.name,
        meta: `${formatDateTime(c.startedAt ?? c.createdAt)} · ${c.status}`,
        hint: `${formatCount(c.stats.total)} sent to`,
      })),
      ...value.filter((v) => !known.has(v)).map((v) => ({ value: v, label: labels(v) })),
    ];
  }, [list.data, value, labels]);

  if (list.isError) return <ProblemError error={list.error} compact />;

  return (
    <SearchablePicker
      id="campaign-picker"
      options={options}
      value={value}
      onChange={onChange}
      query={query}
      onQueryChange={setQuery}
      placeholder="Search past campaigns by name"
      emptyText={q ? `No campaign matches “${q}”` : "No campaigns yet"}
      isLoading={list.isPending}
      isFetching={list.isFetching}
      labelFor={labels}
      footer={
        list.hasNextPage
          ? <button type="button" className="text-xs text-primary underline" onClick={() => void list.fetchNextPage()}>Load more campaigns</button>
          : null
      }
    />
  );
}

/** Batches from earlier runs, by label. */
export function BatchPicker({ value, onChange, enabled = true }: Props<string>) {
  const [query, setQuery] = useState("");
  const q = useDebounced(query.trim(), 250);
  const list = useBatches({ ...(q ? { q } : {}), limit: 50 }, enabled);

  const options = useMemo<PickerOption[]>(() => {
    const rows = list.data?.pages.flatMap((p) => p.data) ?? [];
    const known = new Set(rows.map((b) => b.label));
    return [
      ...rows.map((b) => ({
        value: b.label,
        label: b.label,
        meta: `${formatDateTime(b.createdAt)} · ${b.status}`,
        hint: `${formatCount(b.memberCount)} members`,
      })),
      ...value.filter((v) => !known.has(v)).map((v) => ({ value: v, label: v })),
    ];
  }, [list.data, value]);

  if (list.isError) return <ProblemError error={list.error} compact />;

  return (
    <SearchablePicker
      id="batch-picker"
      options={options}
      value={value}
      onChange={onChange}
      query={query}
      onQueryChange={setQuery}
      placeholder="Search batch labels (e.g. Batch-1-08-09-2026)"
      emptyText={q ? `No batch matches “${q}”` : "No batches yet"}
      isLoading={list.isPending}
      isFetching={list.isFetching}
      footer={
        list.hasNextPage
          ? <button type="button" className="text-xs text-primary underline" onClick={() => void list.fetchNextPage()}>Load more batches</button>
          : null
      }
    />
  );
}

/** Remembers id → name so a selected campaign keeps its name once the search moves on. */
function useLabelCache(pairs: (readonly [string, string])[]) {
  const [cache] = useState(() => new Map<string, string>());
  for (const [id, name] of pairs) cache.set(id, name);
  return (id: string) => cache.get(id) ?? id;
}
