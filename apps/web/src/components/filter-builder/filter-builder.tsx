"use client";

import { Loader2 } from "lucide-react";
import { formatCount } from "@/components/stat-tile";
import { ProblemError } from "@/components/problem-error";
import { countConditions, type FieldMeta, type FilterGroup } from "@/features/contacts/filter-dsl";
import { FilterGroupEditor } from "./filter-group";
import type { MultiSelectOption } from "./multi-select";

export interface LiveCount {
  count: number | null | undefined;
  isExact: boolean;
  isFetching: boolean;
  error?: unknown;
}

interface FilterBuilderProps {
  value: FilterGroup;
  onChange: (next: FilterGroup) => void;
  catalogue: FieldMeta[];
  tagOptions: MultiSelectOption[];
  liveCount?: LiveCount;
  /** Right-aligned actions under the editor (save, clear, apply). */
  actions?: React.ReactNode;
}

/**
 * Editor for the contacts filter DSL: nested and/or groups (depth ≤ 3), a field
 * picker grouped System / Custom fields / Tags, per-kind operators and typed values.
 * The parent owns the value (usually URL state) and supplies the live count.
 */
export function FilterBuilder({ value, onChange, catalogue, tagOptions, liveCount, actions }: FilterBuilderProps) {
  const complete = countConditions(value);
  return (
    <div className="space-y-3">
      <FilterGroupEditor value={value} onChange={onChange} depth={1} catalogue={catalogue} tagOptions={tagOptions} />
      {liveCount?.error ? <ProblemError error={liveCount.error} compact /> : null}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground" aria-live="polite">
          {complete === 0 ? (
            "Add a condition to narrow the list."
          ) : liveCount ? (
            <span className="inline-flex items-center gap-1.5">
              {liveCount.isFetching ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : null}
              <span className="font-medium text-foreground tabular-nums">{formatCount(liveCount.count, !liveCount.isExact)}</span> matching contacts
              {liveCount.isExact ? "" : " (estimate)"}
            </span>
          ) : null}
        </p>
        {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
      </div>
    </div>
  );
}
