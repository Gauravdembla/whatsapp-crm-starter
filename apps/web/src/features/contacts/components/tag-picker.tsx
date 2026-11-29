"use client";

import { useState } from "react";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { MultiSelect } from "@/components/filter-builder";
import { ProblemError } from "@/components/problem-error";
import { useTags } from "../reference";
import { TagChip } from "./lifecycle-badge";

interface TagPickerProps {
  value: string[];
  onChange: (next: string[]) => void;
  /** Allow typing a name that does not exist yet (the API creates it). */
  allowNew?: boolean;
  placeholder?: string;
}

/** Tag names: pick from existing tags, optionally add a new one by name. */
export function TagPicker({ value, onChange, allowNew = true, placeholder = "Pick tags" }: TagPickerProps) {
  const tags = useTags();
  const [draft, setDraft] = useState("");
  const known = new Set((tags.data ?? []).map((t) => t.name));
  const options = [...(tags.data ?? []).map((t) => ({ value: t.name, label: t.name, color: t.color })), ...value.filter((v) => !known.has(v)).map((v) => ({ value: v, label: `${v} (new)` }))];

  const addDraft = () => {
    const name = draft.trim();
    if (!name) return;
    if (!value.includes(name)) onChange([...value, name]);
    setDraft("");
  };

  return (
    <div className="space-y-2">
      <MultiSelect options={options} value={value} onChange={onChange} placeholder={placeholder} emptyText={tags.isError ? "Tags couldn't be loaded" : allowNew ? "No tags yet — add one below" : "No tags yet"} />
      {tags.isError ? <ProblemError error={tags.error} compact /> : null}
      {value.length ? (
        <div className="flex flex-wrap gap-1">
          {value.map((v) => (
            <TagChip key={v} name={v} color={tags.data?.find((t) => t.name === v)?.color} onRemove={() => onChange(value.filter((x) => x !== v))} />
          ))}
        </div>
      ) : null}
      {allowNew ? (
        <div className="flex gap-2">
          <Input
            value={draft}
            placeholder="New tag name"
            aria-label="New tag name"
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                addDraft();
              }
            }}
          />
          <Button type="button" variant="outline" onClick={addDraft} disabled={!draft.trim()}>
            <Plus className="size-4" /> Add
          </Button>
        </div>
      ) : null}
    </div>
  );
}
