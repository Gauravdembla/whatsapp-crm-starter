"use client";

import * as React from "react";
import { Popover as PopoverPrimitive } from "radix-ui";
import { Check, ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";

export interface SearchableOption {
  value: string;
  label: string;
  /** Options carrying the same group are listed together under its name. */
  group?: string;
  hint?: string;
  disabled?: boolean;
}

interface Props {
  options: SearchableOption[];
  value: string | undefined;
  onChange: (value: string) => void;
  placeholder?: string;
  searchPlaceholder?: string;
  emptyText?: string;
  disabled?: boolean;
  className?: string;
  /** Keeps the given group order; groups not listed follow in first-seen order. */
  groupOrder?: readonly string[];
  "aria-label"?: string;
  id?: string;
}

const UNGROUPED = "__ungrouped__";

/**
 * A select that filters as you type. Behaves like the plain Select for short lists and stays
 * usable at a few hundred options, where scrolling stops being a way to find anything.
 */
export function SearchableSelect({
  options, value, onChange, placeholder = "Select…", searchPlaceholder = "Search…", emptyText = "Nothing matches",
  disabled, className, groupOrder, id, ...rest
}: Props) {
  const [open, setOpen] = React.useState(false);
  const selected = options.find((o) => o.value === value);

  const groups = React.useMemo(() => {
    const byGroup = new Map<string, SearchableOption[]>();
    for (const o of options) {
      const key = o.group ?? UNGROUPED;
      byGroup.set(key, [...(byGroup.get(key) ?? []), o]);
    }
    const order = [...(groupOrder ?? [])].filter((g) => byGroup.has(g));
    for (const key of byGroup.keys()) if (!order.includes(key)) order.push(key);
    return order.map((key) => [key, byGroup.get(key)!] as const);
  }, [options, groupOrder]);

  return (
    <PopoverPrimitive.Root open={open} onOpenChange={setOpen}>
      <PopoverPrimitive.Trigger
        id={id}
        type="button"
        role="combobox"
        aria-expanded={open}
        aria-label={rest["aria-label"]}
        disabled={disabled}
        className={cn(
          "border-input flex h-9 w-full items-center justify-between gap-2 rounded-md border bg-transparent px-3 py-2 text-sm whitespace-nowrap shadow-xs transition-[color,box-shadow] outline-none",
          "focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px] disabled:cursor-not-allowed disabled:opacity-50",
          "dark:bg-input/30 dark:hover:bg-input/50",
          className,
        )}
      >
        <span className={cn("truncate", !selected && "text-muted-foreground")}>{selected?.label ?? placeholder}</span>
        <ChevronDown className="size-4 shrink-0 opacity-50" />
      </PopoverPrimitive.Trigger>
      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Content
          align="start"
          sideOffset={4}
          className="bg-popover text-popover-foreground z-50 w-[var(--radix-popover-trigger-width)] min-w-[12rem] rounded-md border shadow-md outline-none"
        >
          <Command>
            <CommandInput placeholder={searchPlaceholder} />
            <CommandList>
              <CommandEmpty>{emptyText}</CommandEmpty>
              {groups.map(([group, items]) => (
                <CommandGroup key={group} heading={group === UNGROUPED ? undefined : group}>
                  {items.map((o) => (
                    <CommandItem
                      key={o.value}
                      value={`${o.label} ${o.value}`}
                      disabled={o.disabled}
                      onSelect={() => {
                        onChange(o.value);
                        setOpen(false);
                      }}
                    >
                      <Check className={cn("size-4", o.value === value ? "opacity-100" : "opacity-0")} />
                      <span className="truncate">{o.label}</span>
                      {o.hint ? <span className="text-muted-foreground ml-auto text-xs tabular-nums">{o.hint}</span> : null}
                    </CommandItem>
                  ))}
                </CommandGroup>
              ))}
            </CommandList>
          </Command>
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  );
}
