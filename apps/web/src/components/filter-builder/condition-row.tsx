"use client";

import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { SearchableSelect } from "@/components/ui/searchable-select";
import {
  OP_LABELS,
  defaultOp,
  defaultValue,
  findField,
  operatorsFor,
  valueArity,
  type FieldGroup,
  type FieldMeta,
  type FilterCondition,
  type FilterOp,
} from "@/features/contacts/filter-dsl";
import type { MultiSelectOption } from "./multi-select";
import { ValueInput } from "./value-input";

interface ConditionRowProps {
  value: FilterCondition;
  onChange: (next: FilterCondition) => void;
  onRemove: () => void;
  catalogue: FieldMeta[];
  tagOptions: MultiSelectOption[];
}

const GROUP_ORDER: FieldGroup[] = ["System", "Engagement", "Payments", "Custom fields", "Tags"];

export function ConditionRow({ value, onChange, onRemove, catalogue, tagOptions }: ConditionRowProps) {
  const field = findField(catalogue, value.field);
  const ops = field ? operatorsFor(field) : [];

  const pickField = (id: string) => {
    const f = findField(catalogue, id);
    if (!f) return;
    const op = defaultOp(f);
    onChange({ field: id, op, value: defaultValue(f, op) });
  };
  const pickOp = (op: FilterOp) => {
    if (!field) return;
    const keep = valueArity(op) === valueArity(value.op) && field.kind !== "boolean";
    onChange({ ...value, op, value: keep ? value.value : defaultValue(field, op) });
  };

  return (
    <div className="grid grid-cols-[1fr_auto] items-start gap-2 sm:grid-cols-[minmax(10rem,1fr)_minmax(9rem,0.8fr)_minmax(12rem,1.4fr)_auto]">
      <SearchableSelect
        aria-label="Field"
        options={catalogue.map((f) => ({ value: f.id, label: f.label, group: f.group }))}
        groupOrder={GROUP_ORDER}
        value={value.field || undefined}
        onChange={pickField}
        placeholder="Pick a field"
        searchPlaceholder="Search fields…"
        emptyText="No field matches"
      />
      <Button type="button" variant="ghost" size="icon" aria-label="Remove condition" onClick={onRemove} className="sm:order-last">
        <X className="size-4" />
      </Button>
      <SearchableSelect
        aria-label="Operator"
        options={ops.map((op) => ({ value: op, label: OP_LABELS[op] }))}
        value={field ? value.op : undefined}
        onChange={(v) => pickOp(v as FilterOp)}
        disabled={!field}
        placeholder="Operator"
        searchPlaceholder="Search operators…"
      />
      <div className="min-w-0">
        {field ? <ValueInput field={field} op={value.op} value={value.value} onChange={(v) => onChange({ ...value, value: v })} tagOptions={tagOptions} /> : null}
      </div>
    </div>
  );
}
