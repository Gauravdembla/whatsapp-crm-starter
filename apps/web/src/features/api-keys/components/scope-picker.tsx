"use client";

import { API_SCOPES, type ApiScope } from "@aoe/shared";
import { Checkbox } from "@/components/ui/checkbox";
import { SCOPE_DESCRIPTIONS } from "@/features/api-keys/constants";

interface ScopePickerProps {
  value: string[];
  onChange: (scopes: string[]) => void;
  disabled?: boolean;
}

/** Checklist of `API_SCOPES`; choosing `all` collapses the rest. */
export function ScopePicker({ value, onChange, disabled }: ScopePickerProps) {
  const hasAll = value.includes("all");
  const toggle = (scope: ApiScope, on: boolean) => {
    if (scope === "all") return onChange(on ? ["all"] : []);
    const next = on ? [...new Set([...value.filter((s) => s !== "all"), scope])] : value.filter((s) => s !== scope);
    onChange(next);
  };
  return (
    <div className="relative max-h-64 space-y-1.5 overflow-y-auto rounded-md border p-3">
      {API_SCOPES.map((scope) => {
        const checked = hasAll ? true : value.includes(scope);
        return (
          <label key={scope} className="flex cursor-pointer items-start gap-2 text-sm">
            <Checkbox className="mt-0.5" checked={checked} disabled={disabled || (hasAll && scope !== "all")} onCheckedChange={(c) => toggle(scope, Boolean(c))} />
            <span className="min-w-0">
              <span className="font-mono text-xs">{scope}</span>
              <span className="block text-xs text-muted-foreground">{SCOPE_DESCRIPTIONS[scope]}</span>
            </span>
          </label>
        );
      })}
    </div>
  );
}
