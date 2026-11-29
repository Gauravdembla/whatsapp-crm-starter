"use client";

import { useEffect, useMemo, useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import type { ColumnDef } from "@tanstack/react-table";
import { Loader2, MoreHorizontal, Pencil, Plus, Tags, Trash2 } from "lucide-react";
import { toast } from "sonner";
import type { TagDto } from "@/lib/api/dto";
import { errorMessage } from "@/lib/api/problem";
import { formatDateTime } from "@/lib/format/date";
import { useCreateTag, useDeleteTag, usePatchTag, useTags } from "@/features/tags/hooks";
import { useHasRole } from "@/components/auth/require-role";
import { PageHeader } from "@/components/page-header";
import { DataTable } from "@/components/data-table";
import { ProblemError } from "@/components/problem-error";
import { EmptyState } from "@/components/empty-state";
import { formatCount } from "@/components/stat-tile";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button, buttonVariants } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

const schema = z.object({
  name: z.string().trim().min(1, "Name is required").max(100),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/, "Hex colour like #1a2b3c").or(z.literal("")),
});
type Values = z.infer<typeof schema>;

function TagDialog({ open, onOpenChange, tag }: { open: boolean; onOpenChange: (o: boolean) => void; tag: TagDto | null }) {
  const create = useCreateTag();
  const patch = usePatchTag();
  const mutation = tag ? patch : create;
  const form = useForm<Values>({ resolver: zodResolver(schema), defaultValues: { name: tag?.name ?? "", color: tag?.color ?? "" } });
  const { errors } = form.formState;
  const color = form.watch("color");

  useEffect(() => {
    if (open) {
      form.reset({ name: tag?.name ?? "", color: tag?.color ?? "" });
      create.reset();
      patch.reset();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, tag?.id]);

  const onSubmit = form.handleSubmit(async (v) => {
    const body = { name: v.name, color: v.color || null };
    try {
      if (tag) await patch.mutateAsync({ id: tag.id, body });
      else await create.mutateAsync(body);
      toast.success(tag ? `Renamed to ${v.name}` : `Created ${v.name}`);
      onOpenChange(false);
    } catch {
      /* rendered below */
    }
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-sm">
        <form onSubmit={onSubmit} className="space-y-4" noValidate>
          <DialogHeader>
            <DialogTitle>{tag ? `Edit ${tag.name}` : "New tag"}</DialogTitle>
            <DialogDescription>Tags are applied to contacts manually, by bulk actions, by imports and by webinar rules.</DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="tag-name">Name</Label>
            <Input id="tag-name" autoFocus aria-invalid={Boolean(errors.name)} {...form.register("name")} />
            {errors.name ? <p className="text-xs text-destructive">{errors.name.message}</p> : null}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="tag-color">Colour (optional)</Label>
            <div className="flex items-center gap-2">
              <input type="color" value={color || "#64748b"} onChange={(e) => form.setValue("color", e.target.value)} className="size-8 cursor-pointer rounded border bg-transparent p-0.5" aria-label="Pick colour" />
              <Input id="tag-color" placeholder="#1a2b3c" className="font-mono text-xs" aria-invalid={Boolean(errors.color)} {...form.register("color")} />
              {color ? (
                <Button type="button" variant="ghost" size="sm" onClick={() => form.setValue("color", "")}>
                  Clear
                </Button>
              ) : null}
            </div>
            {errors.color ? <p className="text-xs text-destructive">{errors.color.message}</p> : null}
          </div>
          {mutation.isError ? <ProblemError error={mutation.error} compact /> : null}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={mutation.isPending}>
              Cancel
            </Button>
            <Button type="submit" disabled={mutation.isPending}>
              {mutation.isPending ? <Loader2 className="size-4 animate-spin" /> : null} {tag ? "Save" : "Create tag"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function DeleteTagDialog({ tag, onClose }: { tag: TagDto | null; onClose: () => void }) {
  const remove = useDeleteTag();
  const [force, setForce] = useState(false);
  const inUse = (tag?.contactCount ?? 0) > 0;
  useEffect(() => setForce(false), [tag?.id]);
  const confirm = async (e: React.MouseEvent) => {
    e.preventDefault();
    if (!tag) return;
    try {
      const r = await remove.mutateAsync({ id: tag.id, force });
      toast.success(r.removedFrom ? `${tag.name} deleted and removed from ${formatCount(r.removedFrom)} contacts` : `${tag.name} deleted`);
      onClose();
    } catch (err) {
      toast.error(errorMessage(err));
    }
  };
  return (
    <AlertDialog open={tag !== null} onOpenChange={(o) => !o && onClose()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Delete {tag?.name}?</AlertDialogTitle>
          <AlertDialogDescription>
            {inUse ? `This tag is on ${formatCount(tag?.contactCount)} contacts. Deleting it removes the tag from all of them.` : "This tag is not applied to any contact."}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {inUse ? (
          <label className="flex items-start gap-2 text-sm">
            <Checkbox className="mt-0.5" checked={force} onCheckedChange={(c) => setForce(Boolean(c))} />
            <span>I understand: remove it from {formatCount(tag?.contactCount)} contacts</span>
          </label>
        ) : null}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={remove.isPending}>Cancel</AlertDialogCancel>
          <AlertDialogAction onClick={confirm} disabled={remove.isPending || (inUse && !force)} className={buttonVariants({ variant: "destructive" })}>
            {remove.isPending ? <Loader2 className="size-4 animate-spin" /> : null} Delete
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

export function TagsPage() {
  const q = useTags();
  const canDelete = useHasRole(["admin", "manager"]);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<TagDto | null>(null);
  const [deleting, setDeleting] = useState<TagDto | null>(null);

  const openEdit = (t: TagDto) => {
    setEditing(t);
    setOpen(true);
  };

  const columns = useMemo<ColumnDef<TagDto, unknown>[]>(
    () => [
      {
        id: "name",
        header: "Name",
        enableHiding: false,
        cell: ({ row }) => (
          <span className="flex items-center gap-2 font-medium">
            <span className="size-2.5 shrink-0 rounded-full border" style={{ backgroundColor: row.original.color ?? "transparent" }} aria-hidden />
            {row.original.name}
          </span>
        ),
      },
      { id: "contactCount", header: "Contacts", cell: ({ row }) => <span className="tabular-nums">{formatCount(row.original.contactCount)}</span> },
      { id: "color", header: "Colour", cell: ({ row }) => (row.original.color ? <code className="font-mono text-xs">{row.original.color}</code> : "—") },
      { id: "createdAt", header: "Created", cell: ({ row }) => formatDateTime(row.original.createdAt) },
      {
        id: "actions",
        header: "",
        enableHiding: false,
        size: 48,
        cell: ({ row }) => (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${row.original.name}`} onClick={(e) => e.stopPropagation()}>
                <MoreHorizontal className="size-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-40" onClick={(e) => e.stopPropagation()}>
              <DropdownMenuItem onClick={() => openEdit(row.original)}>
                <Pencil className="size-4" /> Rename
              </DropdownMenuItem>
              {canDelete ? (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem variant="destructive" onClick={() => setDeleting(row.original)}>
                    <Trash2 className="size-4" /> Delete
                  </DropdownMenuItem>
                </>
              ) : null}
            </DropdownMenuContent>
          </DropdownMenu>
        ),
      },
    ],
    [canDelete],
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Tags"
        description="Labels applied to contacts. Usage counts are exact."
        actions={
          <Button size="sm" onClick={() => { setEditing(null); setOpen(true); }}>
            <Plus className="size-4" /> New tag
          </Button>
        }
      />
      <DataTable
        error={q.error}
        onRetry={() => void q.refetch()}
        columns={columns}
        data={q.data ?? []}
        isLoading={q.isPending}
        getRowId={(t) => t.id}
        onRowClick={openEdit}
        initialColumnVisibility={{ color: false }}
        emptyState={<EmptyState icon={Tags} title="No tags" description="Create a tag to group contacts, e.g. membership tiers or webinar cohorts." className="border-0" />}
      />
      <TagDialog open={open} onOpenChange={setOpen} tag={editing} />
      <DeleteTagDialog tag={deleting} onClose={() => setDeleting(null)} />
    </div>
  );
}
