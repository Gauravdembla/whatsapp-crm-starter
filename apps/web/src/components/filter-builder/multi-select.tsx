"use client";

import { useMemo, useState } from "react";
import { ChevronDown, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";

export interface MultiSelectOption {
  value: string;
  label: string;
  color?: string | null;
}

interface MultiSelectProps {
  options: MultiSelectOption[];
  value: string[];
  onChange: (next: string[]) => void;
  placeholder?: string;
  label?: string;
  emptyText?: string;
  className?: string;
}

/** Threshold above which scrolling stops being a way to find anything. */
const SEARCH_FROM = 8;

/** Checkbox dropdown for picking several known values (tags, enum options), searchable once the list grows. */
export function MultiSelect({ options, value, onChange, placeholder = "Select…", label, emptyText = "Nothing to pick", className }: MultiSelectProps) {
  const [query, setQuery] = useState("");
  const selected = options.filter((o) => value.includes(o.value));
  const searchable = options.length >= SEARCH_FROM;
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? options.filter((o) => o.label.toLowerCase().includes(q) || o.value.toLowerCase().includes(q)) : options;
  }, [options, query]);
  const summary = selected.length === 0 ? placeholder : selected.length <= 2 ? selected.map((s) => s.label).join(", ") : `${selected.length} selected`;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant="outline" className={cn("w-full justify-between font-normal", !selected.length && "text-muted-foreground", className)}>
          <span className="truncate">{summary}</span>
          <ChevronDown className="size-4 opacity-60" aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="max-h-72 w-64 overflow-y-auto">
        {label ? (
          <>
            <DropdownMenuLabel>{label}</DropdownMenuLabel>
            <DropdownMenuSeparator />
          </>
        ) : null}
        {searchable ? (
          <div className="relative px-1 pb-1" onKeyDown={(e) => e.stopPropagation()}>
            <Search className="text-muted-foreground pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2" aria-hidden />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search…"
              aria-label="Search options"
              className="h-8 pl-8"
              autoFocus
            />
          </div>
        ) : null}
        {options.length === 0 ? <p className="px-2 py-1.5 text-xs text-muted-foreground">{emptyText}</p> : null}
        {options.length && !shown.length ? <p className="px-2 py-1.5 text-xs text-muted-foreground">Nothing matches</p> : null}
        {shown.map((o) => (
          <DropdownMenuCheckboxItem
            key={o.value}
            checked={value.includes(o.value)}
            onSelect={(e) => e.preventDefault()}
            onCheckedChange={(on) => onChange(on ? [...value, o.value] : value.filter((v) => v !== o.value))}
          >
            {o.color ? <span className="mr-1.5 inline-block size-2 rounded-full" style={{ background: o.color }} /> : null}
            {o.label}
          </DropdownMenuCheckboxItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
