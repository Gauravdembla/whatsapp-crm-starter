"use client";

import type { ReactNode } from "react";
import { Loader2, Search, X } from "lucide-react";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

export interface PickerOption {
  value: string;
  label: string;
  /** Right-hand detail, e.g. a count. */
  hint?: string;
  /** Second line under the label, e.g. a date. */
  meta?: string;
  /** Shown but not tickable, with the reason as its second line. */
  disabled?: boolean;
}

interface Props {
  id: string;
  options: PickerOption[];
  value: string[];
  onChange: (next: string[]) => void;
  query: string;
  onQueryChange: (q: string) => void;
  placeholder?: string;
  emptyText?: string;
  isLoading?: boolean;
  isFetching?: boolean;
  /** Labels for chips whose option is not in the current (searched) page. */
  labelFor?: (value: string) => string;
  footer?: ReactNode;
}

/**
 * Search-as-you-type multi-select for lists too long to drop down — around 200 lead
 * sources and every past campaign. Selected values stay visible as chips while searching.
 */
export function SearchablePicker({ id, options, value, onChange, query, onQueryChange, placeholder = "Search…", emptyText = "Nothing matches", isLoading, isFetching, labelFor, footer }: Props) {
  const toggle = (v: string) => onChange(value.includes(v) ? value.filter((x) => x !== v) : [...value, v]);

  return (
    <div className="space-y-2">
      {value.length ? (
        <div className="flex flex-wrap gap-1">
          {value.map((v) => (
            <span key={v} className="inline-flex items-center gap-1 rounded-full border bg-accent/50 py-0.5 pr-1 pl-2 text-xs">
              <span className="max-w-60 truncate">{labelFor?.(v) ?? options.find((o) => o.value === v)?.label ?? v}</span>
              <button type="button" aria-label={`Remove ${labelFor?.(v) ?? v}`} className="rounded-full p-0.5 hover:bg-background" onClick={() => toggle(v)}>
                <X className="size-3" />
              </button>
            </span>
          ))}
          <button type="button" className="text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground" onClick={() => onChange([])}>
            Clear all
          </button>
        </div>
      ) : null}

      <div className="relative">
        <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
        <Input id={id} value={query} onChange={(e) => onQueryChange(e.target.value)} placeholder={placeholder} className="pl-8" autoComplete="off" />
        {isFetching ? <Loader2 className="absolute top-1/2 right-2.5 size-4 -translate-y-1/2 animate-spin text-muted-foreground" aria-hidden /> : null}
      </div>

      {/* relative: each checkbox's hidden input is absolutely positioned; without an anchor here they
          escape the scroll box and stretch the dialog far below its content. */}
      <div className="relative max-h-56 overflow-y-auto rounded-md border" role="group" aria-labelledby={id}>
        {isLoading ? (
          <div className="space-y-2 p-2">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-6 w-full" />)}</div>
        ) : options.length === 0 ? (
          <p className="p-3 text-xs text-muted-foreground">{emptyText}</p>
        ) : (
          <ul className="divide-y">
            {options.map((o) => {
              const checked = value.includes(o.value);
              return (
                <li key={o.value}>
                  <label className={cn("flex items-center gap-2.5 px-3 py-2 text-sm", o.disabled && !checked ? "cursor-not-allowed opacity-50" : "cursor-pointer hover:bg-accent/40", checked && "bg-accent/30")}>
                    <Checkbox checked={checked} disabled={o.disabled && !checked} onCheckedChange={() => toggle(o.value)} aria-label={o.label} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate">{o.label}</span>
                      {o.meta ? <span className="block truncate text-xs text-muted-foreground">{o.meta}</span> : null}
                    </span>
                    {o.hint ? <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{o.hint}</span> : null}
                  </label>
                </li>
              );
            })}
          </ul>
        )}
        {footer ? <div className="border-t p-2 text-center">{footer}</div> : null}
      </div>
    </div>
  );
}
