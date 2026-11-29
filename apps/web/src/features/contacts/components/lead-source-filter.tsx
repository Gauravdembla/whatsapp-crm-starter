"use client";

import { useState } from "react";
import { ChevronDown, Tags } from "lucide-react";
import { LeadSourcePicker } from "@/components/audience-builder";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";

interface Props {
  value: string[];
  onChange: (next: string[]) => void;
}

/** The same searchable picker the audience builder uses, as a quick filter on the contacts list. */
export function LeadSourceFilter({ value, onChange }: Props) {
  const [open, setOpen] = useState(false);
  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <Button variant={value.length ? "secondary" : "outline"} size="sm">
          <Tags className="size-4" /> Lead source{value.length ? ` (${value.length})` : ""}
          <ChevronDown className="size-4 opacity-60" aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-80 p-3" onKeyDown={(e) => e.stopPropagation()}>
        <LeadSourcePicker id="contacts-lead-source" value={value} onChange={onChange} enabled={open} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
