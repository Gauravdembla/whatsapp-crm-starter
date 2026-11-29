"use client";

import { useState } from "react";
import { X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

interface TokenInputProps {
  value: string[];
  onChange: (next: string[]) => void;
  placeholder?: string;
  inputType?: "text" | "number";
  className?: string;
  "aria-label"?: string;
}

/** Comma / Enter separated values rendered as removable chips (used for `in`, `not_in`). Pasting a list splits it. */
export function TokenInput({ value, onChange, placeholder = "Type and press Enter", inputType = "text", className, ...rest }: TokenInputProps) {
  const [draft, setDraft] = useState("");

  const commit = (raw: string) => {
    const parts = raw
      .split(/[,\n]/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (!parts.length) return;
    onChange([...new Set([...value, ...parts])]);
    setDraft("");
  };

  return (
    <div className={cn("flex min-h-8 w-full flex-wrap items-center gap-1 rounded-lg border border-input bg-transparent px-2 py-1 focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50 dark:bg-input/30", className)}>
      {value.map((t) => (
        <Badge key={t} variant="secondary" className="gap-1 pr-1">
          {t}
          <button type="button" aria-label={`Remove ${t}`} className="rounded-sm hover:bg-foreground/10" onClick={() => onChange(value.filter((v) => v !== t))}>
            <X className="size-3" />
          </button>
        </Badge>
      ))}
      <input
        type={inputType}
        value={draft}
        placeholder={value.length ? "" : placeholder}
        aria-label={rest["aria-label"] ?? "Values"}
        className="min-w-24 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === ",") {
            e.preventDefault();
            commit(draft);
          } else if (e.key === "Backspace" && !draft && value.length) {
            onChange(value.slice(0, -1));
          }
        }}
        onBlur={() => commit(draft)}
        onPaste={(e) => {
          const text = e.clipboardData.getData("text");
          if (/[,\n]/.test(text)) {
            e.preventDefault();
            commit(text);
          }
        }}
      />
    </div>
  );
}
