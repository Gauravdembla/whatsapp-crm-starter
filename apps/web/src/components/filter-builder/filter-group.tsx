"use client";

import { Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  MAX_DEPTH,
  groupChildren,
  groupKind,
  isGroup,
  makeGroup,
  type FieldMeta,
  type FilterGroup,
  type FilterNode,
} from "@/features/contacts/filter-dsl";
import { cn } from "@/lib/utils";
import { ConditionRow } from "./condition-row";
import type { MultiSelectOption } from "./multi-select";

interface FilterGroupEditorProps {
  value: FilterGroup;
  onChange: (next: FilterGroup) => void;
  onRemove?: () => void;
  depth: number;
  catalogue: FieldMeta[];
  tagOptions: MultiSelectOption[];
}

const blankCondition = (): FilterNode => ({ field: "", op: "eq" });

export function FilterGroupEditor({ value, onChange, onRemove, depth, catalogue, tagOptions }: FilterGroupEditorProps) {
  const kind = groupKind(value);
  const children = groupChildren(value);
  const setChildren = (next: FilterNode[]) => onChange(makeGroup(kind, next));
  const replaceAt = (i: number, node: FilterNode) => setChildren(children.map((c, j) => (j === i ? node : c)));
  const removeAt = (i: number) => setChildren(children.filter((_, j) => j !== i));
  const canNest = depth < MAX_DEPTH;

  return (
    <div className={cn("space-y-2 rounded-lg border p-3", depth > 1 && "bg-muted/30")}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs text-muted-foreground">Match</span>
        <Tabs value={kind} onValueChange={(v) => onChange(makeGroup(v as "and" | "or", children))}>
          <TabsList className="h-7">
            <TabsTrigger value="and" className="px-2 text-xs">
              all
            </TabsTrigger>
            <TabsTrigger value="or" className="px-2 text-xs">
              any
            </TabsTrigger>
          </TabsList>
        </Tabs>
        <span className="text-xs text-muted-foreground">of the following</span>
        {onRemove ? (
          <Button type="button" variant="ghost" size="icon-sm" className="ml-auto" aria-label="Remove group" onClick={onRemove}>
            <Trash2 className="size-4" />
          </Button>
        ) : null}
      </div>

      {children.length === 0 ? <p className="text-xs text-muted-foreground">No conditions yet.</p> : null}
      <div className="space-y-2">
        {children.map((child, i) =>
          isGroup(child) ? (
            <FilterGroupEditor key={i} value={child} onChange={(n) => replaceAt(i, n)} onRemove={() => removeAt(i)} depth={depth + 1} catalogue={catalogue} tagOptions={tagOptions} />
          ) : (
            <ConditionRow key={i} value={child} onChange={(n) => replaceAt(i, n)} onRemove={() => removeAt(i)} catalogue={catalogue} tagOptions={tagOptions} />
          ),
        )}
      </div>

      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" size="sm" onClick={() => setChildren([...children, blankCondition()])}>
          <Plus className="size-3.5" /> Condition
        </Button>
        {canNest ? (
          <Button type="button" variant="ghost" size="sm" onClick={() => setChildren([...children, makeGroup(kind === "and" ? "or" : "and", [blankCondition()])])}>
            <Plus className="size-3.5" /> Group
          </Button>
        ) : null}
      </div>
    </div>
  );
}
