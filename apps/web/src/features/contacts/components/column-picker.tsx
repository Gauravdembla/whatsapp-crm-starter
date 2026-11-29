"use client";

import { Settings2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { ColumnMeta } from "../column-prefs";

interface ColumnPickerProps {
  all: ColumnMeta[];
  visible: string[];
  onToggle: (id: string, on: boolean) => void;
  onReset: () => void;
  isCustom: boolean;
}

/** Column visibility (system + custom fields), persisted per user in localStorage. */
export function ColumnPicker({ all, visible, onToggle, onReset, isCustom }: ColumnPickerProps) {
  const system = all.filter((c) => !c.customFieldKey);
  const custom = all.filter((c) => c.customFieldKey);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="sm" aria-label="Choose columns">
          <Settings2 className="size-4" aria-hidden />
          <span className="hidden sm:inline">Columns</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="max-h-[70vh] w-56 overflow-y-auto">
        <DropdownMenuLabel>System</DropdownMenuLabel>
        {system.map((c) => (
          <DropdownMenuCheckboxItem key={c.id} checked={visible.includes(c.id)} disabled={c.id === "name"} onSelect={(e) => e.preventDefault()} onCheckedChange={(v) => onToggle(c.id, Boolean(v))}>
            {c.label}
          </DropdownMenuCheckboxItem>
        ))}
        {custom.length ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuLabel>Custom fields</DropdownMenuLabel>
            {custom.map((c) => (
              <DropdownMenuCheckboxItem key={c.id} checked={visible.includes(c.id)} onSelect={(e) => e.preventDefault()} onCheckedChange={(v) => onToggle(c.id, Boolean(v))}>
                {c.label}
              </DropdownMenuCheckboxItem>
            ))}
          </>
        ) : null}
        {isCustom ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={onReset}>Reset to defaults</DropdownMenuItem>
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
