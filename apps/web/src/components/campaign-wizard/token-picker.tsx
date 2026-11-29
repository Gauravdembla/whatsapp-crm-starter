"use client";

import { useRef } from "react";
import { Braces } from "lucide-react";
import { useCustomFieldKeys } from "@/features/campaigns/hooks";
import { errorMessage } from "@/lib/api/problem";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

const BASE_TOKENS = [
  { token: "{{contact.name}}", label: "Contact name" },
  { token: "{{contact.email}}", label: "Contact email" },
  { token: "{{contact.phone}}", label: "Contact phone" },
  { token: "{{batch.label}}", label: "Batch label" },
];

export function TokenPicker({ onInsert }: { onInsert: (token: string) => void }) {
  const cf = useCustomFieldKeys();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant="outline" size="icon-sm" aria-label="Insert a contact detail" title="Insert a contact detail"><Braces className="size-4" /></Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        <DropdownMenuLabel className="text-xs">Insert a contact detail</DropdownMenuLabel>
        {BASE_TOKENS.map((t) => (
          <DropdownMenuItem key={t.token} onClick={() => onInsert(t.token)}>
            <span className="flex-1">{t.label}</span><code className="text-[10px] text-muted-foreground">{t.token.slice(2, -2)}</code>
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>Custom field</DropdownMenuSubTrigger>
          <DropdownMenuSubContent className="max-h-72 w-56 overflow-y-auto">
            {cf.isPending ? <DropdownMenuItem disabled>Loading…</DropdownMenuItem>
              : cf.isError ? <DropdownMenuItem disabled className="text-destructive">Couldn&apos;t load custom fields: {errorMessage(cf.error)}</DropdownMenuItem>
              : (cf.data ?? []).length === 0 ? <DropdownMenuItem disabled>No custom fields</DropdownMenuItem>
              : (cf.data ?? []).map((f) => (
                <DropdownMenuItem key={f.key} onClick={() => onInsert(`{{contact.cf.${f.key}}}`)}>
                  <span className="flex-1 truncate">{f.label}</span><code className="text-[10px] text-muted-foreground">{f.key}</code>
                </DropdownMenuItem>
              ))}
          </DropdownMenuSubContent>
        </DropdownMenuSub>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

interface TokenInputProps {
  id: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  maxLength?: number;
  invalid?: boolean;
}

/** Text input with a merge-token dropdown that inserts at the caret. */
export function TokenInput({ id, value, onChange, placeholder, maxLength, invalid }: TokenInputProps) {
  const ref = useRef<HTMLInputElement>(null);
  const insert = (token: string) => {
    const el = ref.current;
    const start = el?.selectionStart ?? value.length;
    const end = el?.selectionEnd ?? value.length;
    const next = value.slice(0, start) + token + value.slice(end);
    onChange(next);
    requestAnimationFrame(() => { el?.focus(); el?.setSelectionRange(start + token.length, start + token.length); });
  };
  return (
    <div className="flex items-center gap-1.5">
      <Input ref={ref} id={id} value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} maxLength={maxLength} aria-invalid={invalid} className="font-mono text-sm" />
      <TokenPicker onInsert={insert} />
    </div>
  );
}
