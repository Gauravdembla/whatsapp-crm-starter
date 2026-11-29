"use client";

import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { valueArity, type FieldMeta, type FilterOp } from "@/features/contacts/filter-dsl";
import { MultiSelect, type MultiSelectOption } from "./multi-select";
import { TokenInput } from "./token-input";

interface ValueInputProps {
  field: FieldMeta;
  op: FilterOp;
  value: unknown;
  onChange: (v: unknown) => void;
  tagOptions: MultiSelectOption[];
}

const asList = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : []);
const asPair = (v: unknown): [string, string] => (Array.isArray(v) && v.length === 2 ? [String(v[0] ?? ""), String(v[1] ?? "")] : ["", ""]);
const asText = (v: unknown): string => (v === undefined || v === null ? "" : String(v));

const inputTypeFor = (kind: FieldMeta["kind"]) => (kind === "number" ? "number" : kind === "date" ? "date" : kind === "datetime" ? "datetime-local" : "text");

/** `datetime-local` wants `yyyy-MM-ddTHH:mm` in local time; the API stores ISO instants. */
const toLocalInput = (v: string): string => {
  if (!v || !/Z$|[+-]\d\d:\d\d$/.test(v)) return v;
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return v;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
const fromLocalInput = (v: string): string => {
  if (!v) return v;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? v : d.toISOString();
};
const LABEL: Record<string, string> = { lead: "Lead", customer: "Customer", webinar_lead: "Webinar lead" };
const optionLabel = (o: string) => LABEL[o] ?? o;

/** Renders the right editor for a field's kind and the operator's arity; emits API-ready values. */
export function ValueInput({ field, op, value, onChange, tagOptions }: ValueInputProps) {
  const arity = valueArity(op);
  if (arity === "none") return null;

  if (field.kind === "tags") {
    return <MultiSelect options={tagOptions} value={asList(value)} onChange={onChange} placeholder="Pick tags" emptyText="No tags yet" />;
  }

  if (field.kind === "boolean") {
    return (
      <Select value={value === false ? "false" : "true"} onValueChange={(v) => onChange(v === "true")}>
        <SelectTrigger className="w-full" aria-label="Value">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="true">Yes</SelectItem>
          <SelectItem value="false">No</SelectItem>
        </SelectContent>
      </Select>
    );
  }

  if (field.kind === "enum" && field.options) {
    const opts = field.options.map((o) => ({ value: o, label: optionLabel(o) }));
    if (arity === "list") return <MultiSelect options={opts} value={asList(value)} onChange={onChange} placeholder="Pick values" />;
    return (
      <SearchableSelect
        options={opts.map((o) => ({ value: o.value, label: o.label }))}
        value={asText(value) || undefined}
        onChange={onChange}
        placeholder="Pick a value"
        searchPlaceholder="Search values…"
        aria-label="Value"
      />
    );
  }

  const type = inputTypeFor(field.kind);
  const isDt = field.kind === "datetime";
  const show = (s: string) => (isDt ? toLocalInput(s) : s);
  const coerce = (s: string): unknown => (field.kind === "number" && s !== "" ? Number(s) : isDt ? fromLocalInput(s) : s);

  if (arity === "list") {
    return <TokenInput value={asList(value)} onChange={(list) => onChange(field.kind === "number" ? list.map(Number).filter(Number.isFinite) : list)} inputType={field.kind === "number" ? "number" : "text"} placeholder="Add values, press Enter" />;
  }
  if (arity === "range") {
    const [from, to] = asPair(value);
    return (
      <div className="flex items-center gap-1.5">
        <Input type={type} value={show(from)} aria-label="From" onChange={(e) => onChange([coerce(e.target.value), isDt ? to : coerce(to)])} />
        <span className="text-xs text-muted-foreground">to</span>
        <Input type={type} value={show(to)} aria-label="To" onChange={(e) => onChange([isDt ? from : coerce(from), coerce(e.target.value)])} />
      </div>
    );
  }
  return (
    <Input
      type={type}
      value={show(asText(value))}
      aria-label="Value"
      placeholder={field.kind === "phone" ? "digits, e.g. 98765" : "Value"}
      onChange={(e) => onChange(coerce(e.target.value))}
    />
  );
}
