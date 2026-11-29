"use client";

import { Button } from "@/components/ui/button";
import { groupChildren, isFilterNode, makeGroup, type FilterCondition, type FilterGroup } from "../filter-dsl";

/** Plain-language shortcuts for the handful of questions asked most often. */
const QUICK: { id: string; label: string; condition: FilterCondition }[] = [
  { id: "never-messaged", label: "Never messaged", condition: { field: "wa_exported", op: "eq", value: false } },
  { id: "quiet-30", label: "Not messaged in 30 days", condition: { field: "last_wa_export_at", op: "lt", value: "-30d" } },
  { id: "replied", label: "Has replied", condition: { field: "replied", op: "eq", value: true } },
  { id: "read", label: "Read a message", condition: { field: "wa_read", op: "gt", value: 0 } },
  { id: "suppressed", label: "Opted out", condition: { field: "suppressed", op: "eq", value: true } },
  { id: "paid", label: "Has paid", condition: { field: "payment_count", op: "gt", value: 0 } },
];

const sameCondition = (a: FilterCondition, b: FilterCondition) => a.field === b.field && a.op === b.op && JSON.stringify(a.value ?? null) === JSON.stringify(b.value ?? null);

/** `-30d` is resolved here so the chip keeps meaning "30 days ago" however long the tab stays open. */
const resolve = (c: FilterCondition): FilterCondition =>
  c.value === "-30d" ? { ...c, value: new Date(Date.now() - 30 * 86_400_000).toISOString() } : c;

const isOn = (filter: FilterGroup, c: FilterCondition) =>
  groupChildren(filter).some((n) => isFilterNode(n) && !("and" in n) && !("or" in n) && (n as FilterCondition).field === c.field && (n as FilterCondition).op === c.op);

export function QuickFilters({ value, onChange }: { value: FilterGroup; onChange: (next: FilterGroup) => void }) {
  const toggle = (c: FilterCondition) => {
    const children = groupChildren(value);
    const on = isOn(value, c);
    const next = on
      ? children.filter((n) => !(isFilterNode(n) && !("and" in n) && !("or" in n) && (n as FilterCondition).field === c.field && (n as FilterCondition).op === c.op))
      : [...children, resolve(c)];
    onChange(makeGroup("and", next));
  };

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <span className="text-muted-foreground text-xs">Quick:</span>
      {QUICK.map((q) => {
        const on = isOn(value, q.condition);
        return (
          <Button
            key={q.id}
            type="button"
            size="sm"
            variant={on ? "secondary" : "outline"}
            aria-pressed={on}
            className="h-7 rounded-full px-3 text-xs font-normal"
            onClick={() => toggle(q.condition)}
          >
            {q.label}
          </Button>
        );
      })}
      {groupChildren(value).length ? (
        <Button type="button" size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => onChange(makeGroup("and", []))}>
          Clear
        </Button>
      ) : null}
    </div>
  );
}

export const sameQuickCondition = sameCondition;
