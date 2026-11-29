"use client";

import { useState } from "react";
import { CUSTOM_FIELD_TYPES } from "@aoe/shared";
import { Plus } from "lucide-react";
import type { CustomFieldDto, CustomFieldType, ImportConstants, ImportDto } from "@/lib/api/dto";
import { FIELD_TYPE_LABELS } from "@/features/custom-fields/constants";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select";

export type MappingState = Record<string, string | null>;

const CORE: { value: string; label: string }[] = [
  { value: "name", label: "Name" },
  { value: "phone", label: "Phone" },
  { value: "whatsapp", label: "WhatsApp" },
  { value: "email", label: "Email" },
  { value: "lifecycle", label: "Lifecycle" },
  { value: "tags", label: "Tags (comma separated)" },
];
const SKIP = "__skip__";
const NEW = "__new__";
/** The sheet row number rides along in a snapshot; it is never a contact field. */
const SHEET_ROW = "__sheet_row";
/** Targets a fixed value may fill: identity always comes from the file. */
const FIXED_CORE: { value: string; label: string }[] = [{ value: "name", label: "Name" }, { value: "tags", label: "Tags (comma separated)" }];

interface MappingStepProps {
  imp: Pick<ImportDto, "headers" | "sampleRows" | "originalFilename" | "rowCountEstimate">;
  customFields: CustomFieldDto[];
  mapping: MappingState;
  onChange: (next: MappingState) => void;
  /** Fixed values for fields the file does not carry, e.g. Primary Lead Source = LYF-WHL-DB. */
  constants?: ImportConstants;
  onConstantsChange?: (next: ImportConstants) => void;
}

const readableKey = (key: string) => {
  const s = key.replace(/[_.]+/g, " ").trim();
  return s.charAt(0).toUpperCase() + s.slice(1);
};

export const targetLabel = (t: string | null, defs: CustomFieldDto[]) => {
  if (!t) return "Skip";
  const core = CORE.find((c) => c.value === t);
  if (core) return core.label;
  if (t.startsWith("cf.")) return defs.find((d) => `cf.${d.key}` === t)?.label ?? readableKey(t.slice(3));
  if (t.startsWith("cf:new:")) return `New field: ${t.split(":")[2]}`;
  return readableKey(t);
};

/** Header → target picker with the API's suggestions prefilled and a sample of the first rows under each header. */
export function MappingStep({ imp, customFields, mapping, onChange, constants, onConstantsChange }: MappingStepProps) {
  const used = new Set(Object.values(mapping).filter((v): v is string => !!v));
  const count = (t: string) => Object.values(mapping).filter((v) => v === t).length;
  const headers = imp.headers.filter((h) => h !== SHEET_ROW);
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">
        {headers.length} columns detected in <span className="font-medium text-foreground">{imp.originalFilename}</span>
        {imp.rowCountEstimate ? ` · about ${imp.rowCountEstimate.toLocaleString("en-IN")} rows` : ""}. Map at least a phone or an email; unmapped columns are ignored.
      </p>
      <div className="overflow-x-auto rounded-lg border">
        <table className="w-full text-sm">
          <thead className="bg-muted/50 text-xs text-muted-foreground">
            <tr>
              <th className="px-3 py-2 text-left font-medium">CSV column</th>
              <th className="px-3 py-2 text-left font-medium">Sample values</th>
              <th className="w-72 px-3 py-2 text-left font-medium">Import as</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {headers.map((h) => (
              <HeaderRow key={h} header={h} samples={imp.sampleRows.map((r) => r[h] ?? "").filter(Boolean).slice(0, 3)} value={mapping[h] ?? null} customFields={customFields} duplicate={(mapping[h] ? count(mapping[h] as string) : 0) > 1} onChange={(t) => onChange({ ...mapping, [h]: t })} />
            ))}
          </tbody>
        </table>
      </div>
      {!used.has("phone") && !used.has("email") ? <p className="text-xs text-destructive">Map a phone or email column to identify contacts.</p> : null}
      {constants && onConstantsChange ? <FixedValues constants={constants} onChange={onConstantsChange} customFields={customFields} taken={used} /> : null}
    </div>
  );
}

/** Fields every imported row gets the same value for, chosen here instead of read from a column. */
function FixedValues({ constants, onChange, customFields, taken }: { constants: ImportConstants; onChange: (next: ImportConstants) => void; customFields: CustomFieldDto[]; taken: Set<string> }) {
  const entries = Object.entries(constants);
  const options = [...FIXED_CORE, ...customFields.map((d) => ({ value: `cf.${d.key}`, label: d.label }))];
  const free = options.filter((o) => !taken.has(o.value) && !(o.value in constants));
  const set = (target: string, value: string) => onChange({ ...constants, [target]: value });
  const rename = (from: string, to: string) => {
    const next: ImportConstants = {};
    for (const [k, v] of entries) next[k === from ? to : k] = v;
    onChange(next);
  };
  const remove = (target: string) => {
    const next = { ...constants };
    delete next[target];
    onChange(next);
  };
  return (
    <div className="space-y-2 rounded-lg border p-3">
      <p className="text-sm font-medium">Fields with a fixed value</p>
      <p className="text-xs text-muted-foreground">For anything the file does not have a column for, e.g. Primary Lead Source. Every imported row gets this value.</p>
      {entries.map(([target, value]) => (
        <div key={target} className="flex flex-wrap items-center gap-2">
          <Select value={target} onValueChange={(v) => rename(target, v)}>
            <SelectTrigger className="w-56" aria-label="Fixed value field"><SelectValue>{options.find((o) => o.value === target)?.label ?? target}</SelectValue></SelectTrigger>
            <SelectContent>
              {[options.find((o) => o.value === target), ...free].filter((o): o is { value: string; label: string } => !!o).map((o) => (
                <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Input value={value} onChange={(e) => set(target, e.target.value)} placeholder="Value for every row" aria-label={`Fixed value for ${target}`} className="w-64" />
          <Badge variant="secondary">fixed</Badge>
          <Button size="sm" variant="ghost" onClick={() => remove(target)} aria-label={`Remove fixed value for ${target}`}>Remove</Button>
        </div>
      ))}
      {free.length ? (
        <Button size="sm" variant="outline" onClick={() => set(free[0]!.value, "")}>
          <Plus className="size-3.5" /> Add a field with a fixed value
        </Button>
      ) : null}
      {entries.some(([, v]) => !v.trim()) ? <p className="text-xs text-destructive">Type a value for each fixed field, or remove it.</p> : null}
    </div>
  );
}

function HeaderRow({ header, samples, value, customFields, duplicate, onChange }: { header: string; samples: string[]; value: string | null; customFields: CustomFieldDto[]; duplicate: boolean; onChange: (t: string | null) => void }) {
  const [creating, setCreating] = useState(false);
  const [label, setLabel] = useState(header);
  const [type, setType] = useState<CustomFieldType>("string");
  const selectValue = value === null ? SKIP : value.startsWith("cf:new:") ? NEW : value;

  const pick = (v: string) => {
    if (v === SKIP) return onChange(null);
    if (v === NEW) {
      setCreating(true);
      return;
    }
    setCreating(false);
    onChange(v);
  };
  const confirmNew = () => {
    const clean = label.trim().replace(/:/g, " ");
    if (!clean) return;
    onChange(`cf:new:${clean}:${type}`);
    setCreating(false);
  };

  return (
    <tr className={duplicate ? "bg-amber-50 dark:bg-amber-500/5" : undefined}>
      <td className="px-3 py-2 align-top font-medium">{header}</td>
      <td className="max-w-xs px-3 py-2 align-top text-xs text-muted-foreground">
        {samples.length ? samples.map((s, i) => <span key={i} className="mr-2 inline-block max-w-40 truncate align-bottom" title={s}>{s}</span>) : <span className="italic">empty</span>}
      </td>
      <td className="px-3 py-2 align-top">
        <div className="space-y-2">
          <Select value={selectValue} onValueChange={pick}>
            <SelectTrigger className="w-full" aria-label={`Target for ${header}`}>
              <SelectValue>{value?.startsWith("cf:new:") ? <span className="inline-flex items-center gap-1"><Badge variant="secondary">new</Badge> {targetLabel(value, customFields)}</span> : targetLabel(value, customFields)}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={SKIP}>Skip this column</SelectItem>
              <SelectGroup>
                <SelectLabel>Contact</SelectLabel>
                {CORE.map((c) => (
                  <SelectItem key={c.value} value={c.value}>
                    {c.label}
                  </SelectItem>
                ))}
              </SelectGroup>
              <SelectGroup>
                <SelectLabel>Custom fields</SelectLabel>
                {customFields.map((d) => (
                  <SelectItem key={d.id} value={`cf.${d.key}`}>
                    {d.label}
                  </SelectItem>
                ))}
              </SelectGroup>
              <SelectItem value={NEW}>
                <Plus className="size-3.5" /> Create new custom field…
              </SelectItem>
            </SelectContent>
          </Select>
          {creating ? (
            <div className="flex flex-wrap items-center gap-2 rounded-md border p-2">
              <Input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Field label" aria-label="New field label" className="w-40" />
              <Select value={type} onValueChange={(v) => setType(v as CustomFieldType)}>
                <SelectTrigger className="w-32" aria-label="New field type">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {CUSTOM_FIELD_TYPES.map((t) => (
                    <SelectItem key={t} value={t}>
                      {FIELD_TYPE_LABELS[t]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Button size="sm" onClick={confirmNew} disabled={!label.trim()}>
                Create
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setCreating(false)}>
                Cancel
              </Button>
            </div>
          ) : null}
          {duplicate ? <p className="text-xs text-amber-700 dark:text-amber-400">Another column maps to the same target.</p> : null}
        </div>
      </td>
    </tr>
  );
}
