"use client";

import { useState } from "react";
import { Archive, DatabaseZap, MoreHorizontal, Pencil } from "lucide-react";
import { toast } from "sonner";
import type { CustomFieldDto } from "@/lib/api/dto";
import { errorMessage } from "@/lib/api/problem";
import { useArchiveCustomField, useCreateFieldIndex } from "@/features/custom-fields/hooks";
import { useHasRole } from "@/components/auth/require-role";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";

export function CustomFieldActions({ field: f, onEdit }: { field: CustomFieldDto; onEdit: (f: CustomFieldDto) => void }) {
  const archive = useArchiveCustomField();
  const index = useCreateFieldIndex();
  const isAdmin = useHasRole(["admin"]);
  const [confirmArchive, setConfirmArchive] = useState(false);
  const [confirmIndex, setConfirmIndex] = useState(false);
  const archived = f.archivedAt !== null;
  const canArchive = !archived && !f.isSystem && f.storage !== "column";

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${f.label}`} onClick={(e) => e.stopPropagation()}>
            <MoreHorizontal className="size-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-64" onClick={(e) => e.stopPropagation()}>
          <DropdownMenuItem disabled={archived} onClick={() => onEdit(f)}>
            <Pencil className="size-4" /> Edit
          </DropdownMenuItem>
          {isAdmin && f.storage === "jsonb" && !archived ? (
            <DropdownMenuItem onClick={() => setConfirmIndex(true)}>
              <DatabaseZap className="size-4" /> Speed up filtering on this field (takes a few minutes)
            </DropdownMenuItem>
          ) : null}
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" disabled={!canArchive} onClick={() => setConfirmArchive(true)}>
            <Archive className="size-4" /> Archive
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <ConfirmDialog
        open={confirmArchive}
        onOpenChange={setConfirmArchive}
        title={`Archive ${f.label}?`}
        description="The field disappears from forms, tables and filters. Values already stored on contacts are kept and its key (short name) cannot be reused."
        confirmLabel="Archive"
        destructive
        onConfirm={() =>
          archive
            .mutateAsync(f.id)
            .then(() => toast.success(`${f.label} archived`))
            .catch((e: unknown) => toast.error(errorMessage(e)))
        }
      />
      <ConfirmDialog
        open={confirmIndex}
        onOpenChange={setConfirmIndex}
        title={`Speed up filtering on ${f.label}?`}
        description="Filters and searches on this field become fast across all contacts. It takes a few minutes; everyone can keep working meanwhile."
        confirmLabel="Speed up filtering"
        onConfirm={() =>
          index
            .mutateAsync(f.id)
            .then(() => toast.success(`Filtering on ${f.label} is now fast`))
            .catch((e: unknown) => toast.error(errorMessage(e)))
        }
      />
    </>
  );
}
