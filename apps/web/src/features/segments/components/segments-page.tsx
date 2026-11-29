"use client";

import { ProblemError } from "@/components/problem-error";
import Link from "next/link";
import { useState } from "react";
import { Filter, Pencil, Pin, PinOff, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { formatRelative } from "@/lib/format/date";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { CountBadge } from "@/features/contacts/components/count-badge";
import { LIFECYCLE_LABEL } from "@/features/contacts/components/lifecycle-badge";
import { composeFilter, describeFilter } from "@/features/contacts/filter-dsl";
import { useContactCount } from "@/features/contacts/hooks";
import { useFieldCatalogue } from "@/features/contacts/reference";
import { savedFilterHref, savedFilters, type SavedFilter } from "../store";

export function SegmentsPage() {
  const list = savedFilters.use();
  const fieldCatalogue = useFieldCatalogue();
  const { catalogue } = fieldCatalogue;
  return (
    <div className="space-y-6">
      <PageHeader
        title="Segments"
        description="Saved views of the contact list. Each one re-runs its filter when opened and shows a live estimated count."
        actions={
          <Button size="sm" asChild>
            <Link href="/contacts">
              <Filter className="size-4" /> Build a new filter
            </Link>
          </Button>
        }
      />
      {fieldCatalogue.isError ? <ProblemError error={fieldCatalogue.error} title="Custom field names couldn't be loaded, so some filters below show internal names" /> : null}
      <Alert>
        <AlertTitle>Saved in this browser</AlertTitle>
        <AlertDescription>Segments are stored locally (not on the server yet), so they are per device and per browser. Pin the ones you use daily to the sidebar.</AlertDescription>
      </Alert>
      {list.length === 0 ? (
        <EmptyState
          icon={Filter}
          title="No saved segments"
          description="Open Contacts, build a filter, then choose Saved filters → Save current filter."
          action={
            <Button variant="outline" asChild>
              <Link href="/contacts">Go to contacts</Link>
            </Button>
          }
        />
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          {list.map((s) => (
            <SegmentCard key={s.id} segment={s} summary={describeFilter(s.where, catalogue)} />
          ))}
        </div>
      )}
    </div>
  );
}

function SegmentCard({ segment, summary }: { segment: SavedFilter; summary: string }) {
  const where = composeFilter({ lifecycle: segment.lifecycle, where: segment.where });
  const count = useContactCount(where);
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState(segment.name);
  return (
    <Card>
      <CardContent className="space-y-3 p-4">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <Link href={savedFilterHref(segment)} className="block truncate text-base font-medium hover:underline">
              {segment.name}
            </Link>
            <p className="text-xs text-muted-foreground">
              {segment.lifecycle ? `${LIFECYCLE_LABEL[segment.lifecycle]}s · ` : "All lifecycles · "}
              saved {formatRelative(segment.createdAt)}
            </p>
          </div>
          <CountBadge count={count.data?.count} isExact={count.data?.countIsExact ?? false} isFetching={count.isFetching} />
        </div>
        <p className="line-clamp-3 text-sm text-muted-foreground" title={summary}>
          {summary}
        </p>
        {count.isError ? <ProblemError error={count.error} compact title="Couldn't count this segment" /> : null}
        <div className="flex flex-wrap items-center gap-1">
          <Button size="sm" asChild>
            <Link href={savedFilterHref(segment)}>Open</Link>
          </Button>
          <Button size="sm" variant="ghost" onClick={() => savedFilters.togglePin(segment.id)}>
            {segment.pinned ? <PinOff className="size-4" /> : <Pin className="size-4" />} {segment.pinned ? "Unpin" : "Pin to sidebar"}
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setRenaming(true)}>
            <Pencil className="size-4" /> Rename
          </Button>
          <ConfirmDialog
            title={`Delete "${segment.name}"?`}
            description="Only the saved view is removed; contacts are untouched."
            confirmLabel="Delete"
            destructive
            trigger={
              <Button size="sm" variant="ghost" className="text-destructive">
                <Trash2 className="size-4" /> Delete
              </Button>
            }
            onConfirm={() => (savedFilters.remove(segment.id), toast.success("Segment deleted"))}
          />
        </div>
      </CardContent>
      <Dialog open={renaming} onOpenChange={setRenaming}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Rename segment</DialogTitle>
          </DialogHeader>
          <Input value={name} onChange={(e) => setName(e.target.value)} autoFocus aria-label="Segment name" />
          <DialogFooter>
            <Button variant="outline" onClick={() => setRenaming(false)}>
              Cancel
            </Button>
            <Button disabled={!name.trim()} onClick={() => (savedFilters.update(segment.id, { name: name.trim() }), setRenaming(false))}>
              Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
