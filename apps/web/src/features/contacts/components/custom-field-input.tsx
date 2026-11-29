"use client";

import { ProblemError } from "@/components/problem-error";
import { Eye, EyeOff } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import type { CustomFieldDto, CustomFieldValue } from "@/lib/api/dto";

export const MASKED_VALUE = "••••••";
export type CustomValues = Record<string, CustomFieldValue | undefined>;

interface CustomFieldInputProps {
  def: CustomFieldDto;
  value: CustomFieldValue | undefined;
  onChange: (v: CustomFieldValue | undefined) => void;
  id?: string;
}

const CLEAR = "__clear__";

/** Editor for one custom field, typed by its definition (string / options / number / date / datetime / boolean). */
export function CustomFieldInput({ def, value, onChange, id }: CustomFieldInputProps) {
  const [reveal, setReveal] = useState(false);
  const masked = value === MASKED_VALUE;

  if (def.type === "boolean") {
    return (
      <div className="flex h-8 items-center gap-2">
        <Switch id={id} checked={value === true} onCheckedChange={(on) => onChange(on)} />
        <span className="text-sm text-muted-foreground">{value === true ? "Yes" : value === false ? "No" : "Not set"}</span>
        {value !== undefined && value !== null ? (
          <Button type="button" variant="ghost" size="xs" onClick={() => onChange(null)}>
            Clear
          </Button>
        ) : null}
      </div>
    );
  }
  if (def.options?.length) {
    return (
      <Select value={typeof value === "string" && value ? value : CLEAR} onValueChange={(v) => onChange(v === CLEAR ? null : v)}>
        <SelectTrigger id={id} className="w-full">
          <SelectValue placeholder="Pick a value" />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={CLEAR}>— none —</SelectItem>
          {def.options.map((o) => (
            <SelectItem key={o} value={o}>
              {o}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    );
  }
  const type = def.type === "number" ? "number" : def.type === "date" ? "date" : def.type === "datetime" ? "datetime-local" : def.isSensitive && !reveal ? "password" : "text";
  const text = value === null || value === undefined ? "" : String(value);
  return (
    <div className="flex items-center gap-1">
      <Input
        id={id}
        type={type}
        value={masked && !reveal ? "" : text}
        placeholder={masked ? MASKED_VALUE : undefined}
        onChange={(e) => onChange(e.target.value === "" ? null : def.type === "number" ? Number(e.target.value) : e.target.value)}
      />
      {def.isSensitive && !masked ? (
        <Button type="button" variant="ghost" size="icon-sm" aria-label={reveal ? "Hide value" : "Show value"} onClick={() => setReveal((r) => !r)}>
          {reveal ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
        </Button>
      ) : null}
    </div>
  );
}

interface CustomFieldsFormProps {
  defs: CustomFieldDto[];
  /** The custom-field list's load error; without it a failure would read as "none defined". */
  error?: unknown;
  values: CustomValues;
  onChange: (next: CustomValues) => void;
  idPrefix?: string;
}

/** A labelled grid of custom-field editors. Untouched fields stay `undefined` so patches only send changes. */
export function CustomFieldsForm({ defs, error, values, onChange, idPrefix = "cf" }: CustomFieldsFormProps) {
  if (error) {
    return (
      <div className="space-y-1">
        <p className="text-sm font-medium text-destructive">Custom fields couldn&apos;t be loaded, so they can&apos;t be filled in here.</p>
        <ProblemError error={error} compact />
      </div>
    );
  }
  if (!defs.length) return <p className="text-sm text-muted-foreground">No custom fields defined.</p>;
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      {defs.map((def) => (
        <div key={def.id} className="space-y-1.5">
          <Label htmlFor={`${idPrefix}-${def.key}`} className="flex items-center gap-1.5">
            {def.label}
            {def.isSensitive ? <span className="text-[10px] uppercase text-muted-foreground">sensitive</span> : null}
          </Label>
          <CustomFieldInput id={`${idPrefix}-${def.key}`} def={def} value={values[def.key]} onChange={(v) => onChange({ ...values, [def.key]: v })} />
          {def.description ? <p className="text-xs text-muted-foreground">{def.description}</p> : null}
        </div>
      ))}
    </div>
  );
}

/** Drops untouched (`undefined`) keys and the sensitive mask so only real edits reach the API. */
export function cleanCustomValues(values: CustomValues): Record<string, CustomFieldValue> {
  return Object.fromEntries(Object.entries(values).filter((e): e is [string, CustomFieldValue] => e[1] !== undefined && e[1] !== MASKED_VALUE));
}
