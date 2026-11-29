"use client";

import { useState } from "react";
import { Ban, ChevronDown, Download, Pencil, Repeat, Tags, Trash2, X } from "lucide-react";
import { useHasRole } from "@/components/auth/require-role";
import { formatCount } from "@/components/stat-tile";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import type { ColumnMeta } from "@/features/contacts/column-prefs";
import type { FilterNode } from "@/features/contacts/filter-dsl";
import type { BulkTarget } from "../api";
import type { TrackedBulkJob } from "../hooks";
import { BulkDeleteDialog, BulkEditDialog, BulkLifecycleDialog, BulkSuppressDialog, BulkTagDialog } from "./bulk-dialogs";
import { ExportDialog } from "./export-dialog";

export interface BulkScope {
  /** Explicit ids (page selection) or everything matching `where`. */
  target: BulkTarget;
  count: number | null;
  countIsExact: boolean;
  /** Ids the user unticked under "all matching" — the API has no exclude, so we warn and include them. */
  excludedCount: number;
}

interface BulkActionBarProps {
  scope: BulkScope | null;
  selectedCount: number;
  matchingCount: number | null;
  matchingIsExact: boolean;
  where: FilterNode | undefined;
  onSelectAllMatching: () => void;
  onClear: () => void;
  onStarted: (job: TrackedBulkJob) => void;
  columns: ColumnMeta[];
  visibleColumns: string[];
}

type DialogKind = "tag" | "edit" | "lifecycle" | "suppress" | "delete" | "export" | null;

/** Actions over the selection, or over every contact matching the filter; agents only get export. */
export function BulkActionBar({ scope, selectedCount, matchingCount, matchingIsExact, onSelectAllMatching, onClear, onStarted, columns, visibleColumns }: BulkActionBarProps) {
  const canBulk = useHasRole(["admin", "manager"]);
  const [dialog, setDialog] = useState<DialogKind>(null);
  if (!scope) return null;
  const isAll = "where" in scope.target;
  const props = { target: scope.target, count: scope.count, countIsExact: scope.countIsExact, onStarted };

  return (
    <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-muted/40 px-3 py-2 text-sm">
      <span className="font-medium tabular-nums">
        {isAll ? `All ${formatCount(matchingCount, !matchingIsExact)} matching` : `${formatCount(selectedCount)} selected`}
      </span>
      {!isAll && matchingCount !== null && matchingCount > selectedCount ? (
        <Button variant="link" size="sm" className="h-auto p-0" onClick={onSelectAllMatching}>
          Select all {formatCount(matchingCount, !matchingIsExact)} matching
        </Button>
      ) : null}
      {isAll && scope.excludedCount > 0 ? <span className="text-xs text-amber-700 dark:text-amber-400">{scope.excludedCount} unticked rows are still included</span> : null}
      <div className="ml-auto flex flex-wrap items-center gap-1.5">
        {canBulk ? (
          <>
            <Button size="sm" variant="outline" onClick={() => setDialog("tag")}>
              <Tags className="size-4" /> Tags
            </Button>
            <Button size="sm" variant="outline" onClick={() => setDialog("edit")}>
              <Pencil className="size-4" /> Edit fields
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button size="sm" variant="outline">
                  More <ChevronDown className="size-4" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={() => setDialog("lifecycle")}>
                  <Repeat className="size-4" /> Change lifecycle
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => setDialog("suppress")}>
                  <Ban className="size-4" /> Suppress
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem variant="destructive" onSelect={() => setDialog("delete")}>
                  <Trash2 className="size-4" /> Delete…
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </>
        ) : null}
        <Button size="sm" variant="outline" onClick={() => setDialog("export")}>
          <Download className="size-4" /> Export CSV
        </Button>
        <Button size="sm" variant="ghost" aria-label="Clear selection" onClick={onClear}>
          <X className="size-4" />
        </Button>
      </div>

      {dialog === "tag" ? <BulkTagDialog open onOpenChange={(o) => !o && setDialog(null)} {...props} /> : null}
      {dialog === "edit" ? <BulkEditDialog open onOpenChange={(o) => !o && setDialog(null)} {...props} /> : null}
      {dialog === "lifecycle" ? <BulkLifecycleDialog open onOpenChange={(o) => !o && setDialog(null)} {...props} /> : null}
      {dialog === "suppress" ? <BulkSuppressDialog open onOpenChange={(o) => !o && setDialog(null)} {...props} /> : null}
      {dialog === "delete" ? <BulkDeleteDialog open onOpenChange={(o) => !o && setDialog(null)} {...props} /> : null}
      {dialog === "export" ? (
        <ExportDialog open onOpenChange={(o) => !o && setDialog(null)} target={scope.target} count={scope.count} countIsExact={scope.countIsExact} columns={columns} visible={visibleColumns} onStarted={onStarted} />
      ) : null}
    </div>
  );
}
