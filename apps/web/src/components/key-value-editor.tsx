"use client";

import { Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export interface KeyValueRow {
  key: string;
  value: string;
}

interface KeyValueEditorProps {
  rows: KeyValueRow[];
  onChange: (rows: KeyValueRow[]) => void;
  keyPlaceholder?: string;
  valuePlaceholder?: string;
  addLabel?: string;
  disabled?: boolean;
}

/** Small list editor for string→string maps (custom headers, JSON custom fields). */
export function KeyValueEditor({ rows, onChange, keyPlaceholder = "Key", valuePlaceholder = "Value", addLabel = "Add", disabled }: KeyValueEditorProps) {
  const update = (i: number, patch: Partial<KeyValueRow>) => onChange(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  return (
    <div className="space-y-2">
      {rows.map((row, i) => (
        <div key={i} className="flex items-center gap-2">
          <Input value={row.key} placeholder={keyPlaceholder} onChange={(e) => update(i, { key: e.target.value })} className="font-mono text-xs" disabled={disabled} aria-label={`${keyPlaceholder} ${i + 1}`} />
          <Input value={row.value} placeholder={valuePlaceholder} onChange={(e) => update(i, { value: e.target.value })} className="text-xs" disabled={disabled} aria-label={`${valuePlaceholder} ${i + 1}`} />
          <Button type="button" variant="ghost" size="icon-sm" onClick={() => onChange(rows.filter((_, j) => j !== i))} aria-label="Remove row" disabled={disabled}>
            <Trash2 className="size-4" />
          </Button>
        </div>
      ))}
      <Button type="button" variant="outline" size="sm" onClick={() => onChange([...rows, { key: "", value: "" }])} disabled={disabled}>
        <Plus className="size-4" /> {addLabel}
      </Button>
    </div>
  );
}

export function rowsToRecord(rows: KeyValueRow[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const r of rows) if (r.key.trim()) out[r.key.trim()] = r.value;
  return out;
}

export function recordToRows(rec: Record<string, unknown> | null | undefined): KeyValueRow[] {
  if (!rec) return [];
  return Object.entries(rec).map(([key, value]) => ({ key, value: typeof value === "string" ? value : JSON.stringify(value) }));
}
