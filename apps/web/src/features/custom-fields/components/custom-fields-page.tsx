"use client";

import { useMemo, useState } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { EyeOff, Lock, Plus, SlidersHorizontal } from "lucide-react";
import { toast } from "sonner";
import type { CustomFieldDto } from "@/lib/api/dto";
import { errorMessage } from "@/lib/api/problem";
import { formatDateTime } from "@/lib/format/date";
import { useCustomFields, usePatchCustomField } from "@/features/custom-fields/hooks";
import { FIELD_TYPE_LABELS } from "@/features/custom-fields/constants";
import { useHasRole } from "@/components/auth/require-role";
import { PageHeader } from "@/components/page-header";
import { DataTable } from "@/components/data-table";
import { StatusBadge } from "@/components/status-badge";
import { EmptyState } from "@/components/empty-state";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Switch } from "@/components/ui/switch";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { SwitchField } from "@/components/switch-field";
import { CustomFieldActions } from "./custom-field-actions";
import { CustomFieldForm } from "./custom-field-form";

function ShowInTableSwitch({ f, disabled }: { f: CustomFieldDto; disabled: boolean }) {
  const patch = usePatchCustomField();
  return (
    <div onClick={(e) => e.stopPropagation()}>
      <Switch
        checked={f.showInTable}
        disabled={disabled || patch.isPending || f.archivedAt !== null}
        aria-label={`Show ${f.label} in contacts table`}
        onCheckedChange={(c) =>
          patch
            .mutateAsync({ id: f.id, body: { showInTable: c } })
            .then(() => toast.success(`${f.label} ${c ? "shown in" : "hidden from"} the contacts table`))
            .catch((e: unknown) => toast.error(errorMessage(e)))
        }
      />
    </div>
  );
}

export function CustomFieldsPage() {
  const [includeArchived, setIncludeArchived] = useState(false);
  const q = useCustomFields(includeArchived);
  const canWrite = useHasRole(["admin", "manager"]);
  const [createOpen, setCreateOpen] = useState(false);
  const [editing, setEditing] = useState<CustomFieldDto | null>(null);
  const [editOpen, setEditOpen] = useState(false);

  const openEdit = (f: CustomFieldDto) => {
    if (f.archivedAt) return;
    setEditing(f);
    setEditOpen(true);
  };

  const columns = useMemo<ColumnDef<CustomFieldDto, unknown>[]>(
    () => [
      {
        id: "label",
        header: "Label",
        enableHiding: false,
        cell: ({ row }) => (
          <div className="flex items-center gap-2">
            <span className={row.original.archivedAt ? "text-muted-foreground line-through" : "font-medium"}>{row.original.label}</span>
            {row.original.isSystem ? (
              <Tooltip>
                <TooltipTrigger asChild>
                  <Lock className="size-3.5 text-muted-foreground" aria-label="System field" />
                </TooltipTrigger>
                <TooltipContent>Built-in field</TooltipContent>
              </Tooltip>
            ) : null}
            {row.original.isSensitive ? (
              <Tooltip>
                <TooltipTrigger asChild>
                  <EyeOff className="size-3.5 text-amber-700 dark:text-amber-400" aria-label="Sensitive" />
                </TooltipTrigger>
                <TooltipContent>Sensitive: masked in exports and logs</TooltipContent>
              </Tooltip>
            ) : null}
          </div>
        ),
      },
      { id: "key", header: "Key", enableHiding: false, cell: ({ row }) => <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs">{row.original.key}</code> },
      { id: "type", header: "Type", cell: ({ row }) => FIELD_TYPE_LABELS[row.original.type] },
      {
        id: "storage",
        header: "Stored as",
        cell: ({ row }) => (
          <Tooltip>
            <TooltipTrigger asChild>
              <span>
                <StatusBadge status={row.original.storage} label={row.original.storage === "column" ? "Standard field" : "Extra field"} />
              </span>
            </TooltipTrigger>
            <TooltipContent>{row.original.storage === "column" ? "Built into every contact and always fast to filter" : "An admin can speed up filtering on this field from the row menu"}</TooltipContent>
          </Tooltip>
        ),
      },
      { id: "showInTable", header: "In table", size: 90, cell: ({ row }) => <ShowInTableSwitch f={row.original} disabled={!canWrite} /> },
      { id: "sensitive", header: "Sensitive", cell: ({ row }) => (row.original.isSensitive ? <Badge variant="secondary">Yes</Badge> : <span className="text-muted-foreground">No</span>) },
      { id: "options", header: "Options", cell: ({ row }) => (row.original.options?.length ? <span className="text-xs text-muted-foreground">{row.original.options.length} values</span> : "—") },
      { id: "position", header: "Position", cell: ({ row }) => <span className="tabular-nums text-muted-foreground">{row.original.position}</span> },
      { id: "archivedAt", header: "Archived", cell: ({ row }) => (row.original.archivedAt ? <StatusBadge status="archived" label={formatDateTime(row.original.archivedAt)} /> : "—") },
      ...(canWrite ? [{ id: "actions", header: "", enableHiding: false, size: 48, cell: ({ row }) => <CustomFieldActions field={row.original} onEdit={openEdit} /> } satisfies ColumnDef<CustomFieldDto, unknown>] : []),
    ],
    [canWrite],
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Custom fields"
        description="Extra details kept on each contact, such as lead source or webinar date. Standard fields are always fast to filter; filtering on extra fields can be sped up from the row menu."
        actions={
          canWrite ? (
            <Button size="sm" onClick={() => setCreateOpen(true)}>
              <Plus className="size-4" /> New field
            </Button>
          ) : null
        }
      />
      <DataTable
        error={q.error}
        onRetry={() => void q.refetch()}
        columns={columns}
        data={q.data ?? []}
        isLoading={q.isPending}
        getRowId={(f) => f.id}
        onRowClick={canWrite ? openEdit : undefined}
        initialColumnVisibility={{ options: false, archivedAt: includeArchived }}
        toolbar={
          <SwitchField id="include-archived" label="Include archived" checked={includeArchived} onCheckedChange={setIncludeArchived} />
        }
        emptyState={<EmptyState icon={SlidersHorizontal} title="No custom fields" description="Add a field to capture attribution or webinar data on contacts." className="border-0" />}
      />

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>New custom field</DialogTitle>
            <DialogDescription>The key (short name) is made from the label and cannot change later.</DialogDescription>
          </DialogHeader>
          <CustomFieldForm field={null} open={createOpen} onDone={() => setCreateOpen(false)} onCancel={() => setCreateOpen(false)} />
        </DialogContent>
      </Dialog>

      <Sheet open={editOpen} onOpenChange={setEditOpen}>
        <SheetContent className="flex w-full flex-col sm:max-w-lg">
          <SheetHeader>
            <SheetTitle>{editing ? `Edit ${editing.label}` : "Edit field"}</SheetTitle>
            <SheetDescription>
              {editing ? (
                <>
                  Key <code className="font-mono">{editing.key}</code> · {editing.storage === "column" ? "Standard field" : "Extra field"}
                </>
              ) : null}
            </SheetDescription>
          </SheetHeader>
          <div className="flex-1 overflow-y-auto px-4 pb-4">
            <CustomFieldForm field={editing} open={editOpen} onDone={() => setEditOpen(false)} onCancel={() => setEditOpen(false)} />
          </div>
        </SheetContent>
      </Sheet>
    </div>
  );
}
