"use client";

import Link from "next/link";
import { useState } from "react";
import { Bookmark, BookmarkCheck, Pin, PinOff, Trash2 } from "lucide-react";
import { toast } from "sonner";
import type { ContactLifecycle } from "@/lib/api/dto";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { savedFilterHref, savedFilters } from "@/features/segments/store";
import type { FilterGroup } from "../filter-dsl";

interface SavedFiltersMenuProps {
  current: FilterGroup;
  lifecycle: ContactLifecycle | null;
  hasConditions: boolean;
  /** Segment currently applied (from `?segment=`), if any. */
  activeId: string | null;
}

/** Save the current filter as a named view (localStorage) and jump between saved ones. */
export function SavedFiltersMenu({ current, lifecycle, hasConditions, activeId }: SavedFiltersMenuProps) {
  const list = savedFilters.use();
  const [saveOpen, setSaveOpen] = useState(false);
  const [name, setName] = useState("");
  const [pinned, setPinned] = useState(false);
  const active = list.find((s) => s.id === activeId);

  const save = () => {
    const item = savedFilters.add({ name, where: current, lifecycle, pinned });
    toast.success(`Saved "${item.name}"`, { description: pinned ? "Pinned to the sidebar under Segments." : "Find it under Contacts → Segments." });
    setSaveOpen(false);
    setName("");
    setPinned(false);
  };

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" size="sm">
            {active ? <BookmarkCheck className="size-4" /> : <Bookmark className="size-4" />}
            <span className="hidden sm:inline">{active ? active.name : "Saved filters"}</span>
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-64">
          <DropdownMenuItem disabled={!hasConditions} onSelect={() => setSaveOpen(true)}>
            <Bookmark className="size-4" /> Save current filter…
          </DropdownMenuItem>
          {active ? (
            <DropdownMenuItem onSelect={() => (savedFilters.update(active.id, { where: current, lifecycle }), toast.success(`Updated "${active.name}"`))}>
              <BookmarkCheck className="size-4" /> Update &ldquo;{active.name}&rdquo;
            </DropdownMenuItem>
          ) : null}
          <DropdownMenuSeparator />
          <DropdownMenuLabel>Saved in this browser</DropdownMenuLabel>
          {list.length === 0 ? <p className="px-2 py-1.5 text-xs text-muted-foreground">Nothing saved yet.</p> : null}
          {list.map((s) => (
            <DropdownMenuItem key={s.id} asChild className="justify-between">
              <Link href={savedFilterHref(s)}>
                <span className="truncate">{s.name}</span>
                <span className="flex items-center gap-0.5">
                  <button type="button" aria-label={s.pinned ? "Unpin" : "Pin to sidebar"} className="rounded p-0.5 hover:bg-muted" onClick={(e) => (e.preventDefault(), e.stopPropagation(), savedFilters.togglePin(s.id))}>
                    {s.pinned ? <PinOff className="size-3.5" /> : <Pin className="size-3.5" />}
                  </button>
                  <button type="button" aria-label="Delete saved filter" className="rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-destructive" onClick={(e) => (e.preventDefault(), e.stopPropagation(), savedFilters.remove(s.id))}>
                    <Trash2 className="size-3.5" />
                  </button>
                </span>
              </Link>
            </DropdownMenuItem>
          ))}
          <DropdownMenuSeparator />
          <DropdownMenuItem asChild>
            <Link href="/contacts/segments">Manage segments</Link>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <Dialog open={saveOpen} onOpenChange={setSaveOpen}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Save filter</DialogTitle>
            <DialogDescription>Saved views live in this browser only; the count is recomputed each time you open one.</DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="sf-name">Name</Label>
            <Input id="sf-name" autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Facebook leads, Sept" onKeyDown={(e) => e.key === "Enter" && name.trim() && save()} />
          </div>
          <Label className="flex items-center gap-2 font-normal">
            <Checkbox checked={pinned} onCheckedChange={(v) => setPinned(Boolean(v))} /> Pin to the sidebar
          </Label>
          <DialogFooter>
            <Button variant="outline" onClick={() => setSaveOpen(false)}>
              Cancel
            </Button>
            <Button disabled={!name.trim()} onClick={save}>
              Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
