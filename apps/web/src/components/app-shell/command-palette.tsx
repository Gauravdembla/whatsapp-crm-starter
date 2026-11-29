"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useTheme } from "next-themes";
import { LogOut, Moon, Search, Sun } from "lucide-react";
import { NAV_EXTRA, NAV_GROUPS, NAV_TOP, canSee } from "@/config/nav";
import { useLogout, useRole } from "@/features/auth/hooks";
import { Button } from "@/components/ui/button";
import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
  CommandShortcut,
} from "@/components/ui/command";

export function CommandPalette() {
  const [open, setOpen] = useState(false);
  const router = useRouter();
  const role = useRole();
  const { setTheme, resolvedTheme } = useTheme();
  const logout = useLogout();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "k" && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        setOpen((o) => !o);
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  const go = (href: string) => {
    setOpen(false);
    router.push(href);
  };

  const groups = NAV_GROUPS.filter((g) => canSee(role, g.roles)).map((g) => ({ ...g, items: g.items.filter((i) => canSee(role, i.roles)) })).filter((g) => g.items.length);

  return (
    <>
      <Button variant="outline" size="sm" className="h-8 w-full justify-start gap-2 text-muted-foreground sm:w-56 md:w-64" onClick={() => setOpen(true)}>
        <Search className="size-4" aria-hidden />
        <span className="flex-1 text-left">Search or jump to…</span>
        <kbd className="pointer-events-none hidden rounded border bg-muted px-1.5 font-mono text-[10px] font-medium sm:inline">⌘K</kbd>
      </Button>
      <CommandDialog open={open} onOpenChange={setOpen} title="Command palette" description="Jump to a page or run an action">
        <Command>
        <CommandInput placeholder="Type a page or action…" />
        <CommandList>
          <CommandEmpty>No results.</CommandEmpty>
          <CommandGroup heading="Pages">
            {NAV_TOP.map((i) => (
              <CommandItem key={i.href} value={i.title} onSelect={() => go(i.href)}>
                <i.icon className="size-4" /> {i.title}
              </CommandItem>
            ))}
            {NAV_EXTRA.filter((i) => canSee(role, i.roles)).map((i) => (
              <CommandItem key={i.href} value={i.title} onSelect={() => go(i.href)}>
                <i.icon className="size-4" /> {i.title}
              </CommandItem>
            ))}
          </CommandGroup>
          {groups.map((g) => (
            <CommandGroup key={g.title} heading={g.title}>
              {g.items.map((i) => (
                <CommandItem key={i.href} value={`${g.title} ${i.title}`} onSelect={() => go(i.href)}>
                  <i.icon className="size-4" /> {i.title}
                  <CommandShortcut className="hidden sm:inline">{g.title}</CommandShortcut>
                </CommandItem>
              ))}
            </CommandGroup>
          ))}
          <CommandSeparator />
          <CommandGroup heading="Actions">
            <CommandItem value="toggle theme dark light" onSelect={() => { setTheme(resolvedTheme === "dark" ? "light" : "dark"); setOpen(false); }}>
              {resolvedTheme === "dark" ? <Sun className="size-4" /> : <Moon className="size-4" />} Toggle theme
            </CommandItem>
            <CommandItem value="log out sign out" onSelect={() => { setOpen(false); logout.mutate(); }}>
              <LogOut className="size-4" /> Log out
            </CommandItem>
          </CommandGroup>
        </CommandList>
        </Command>
      </CommandDialog>
    </>
  );
}
