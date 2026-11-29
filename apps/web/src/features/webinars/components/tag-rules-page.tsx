"use client";

import { useMemo, useState } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { MoreHorizontal, Pencil, Plus, Star, Tags, Trash2 } from "lucide-react";
import { toast } from "sonner";
import type { TagPrefixFormat, TagRuleDto } from "@/lib/api/dto";
import { errorMessage } from "@/lib/api/problem";
import { formatDateTime } from "@/lib/format/date";
import { useDeleteTagRule, usePatchTagRule, useTagRules } from "@/features/webinars/hooks";
import { PREFIX_FORMAT_LABELS } from "@/features/webinars/constants";
import { useHasRole } from "@/components/auth/require-role";
import { PageHeader } from "@/components/page-header";
import { DataTable } from "@/components/data-table";
import { EmptyState } from "@/components/empty-state";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { TagRuleDialog } from "./tag-rule-dialog";
import { TagPreview } from "./tag-preview";

function RuleActions({ rule, onEdit }: { rule: TagRuleDto; onEdit: (r: TagRuleDto) => void }) {
  const patch = usePatchTagRule();
  const remove = useDeleteTagRule();
  const [confirm, setConfirm] = useState(false);
  const run = (p: Promise<unknown>, ok: string) => p.then(() => toast.success(ok)).catch((e: unknown) => toast.error(errorMessage(e)));
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${rule.name}`} onClick={(e) => e.stopPropagation()}>
            <MoreHorizontal className="size-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-44" onClick={(e) => e.stopPropagation()}>
          <DropdownMenuItem onClick={() => onEdit(rule)}>
            <Pencil className="size-4" /> Edit
          </DropdownMenuItem>
          {!rule.isDefault ? (
            <DropdownMenuItem onClick={() => run(patch.mutateAsync({ id: rule.id, body: { isDefault: true } }), `${rule.name} is now the default`)}>
              <Star className="size-4" /> Make default
            </DropdownMenuItem>
          ) : null}
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onClick={() => setConfirm(true)}>
            <Trash2 className="size-4" /> Delete
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title={`Delete ${rule.name}?`}
        description="Rules used by a current or future webinar cannot be deleted. Past webinars that used it keep their tag."
        confirmLabel="Delete"
        destructive
        onConfirm={() => run(remove.mutateAsync(rule.id), `${rule.name} deleted`)}
      />
    </>
  );
}

export function TagRulesPage() {
  const q = useTagRules();
  const canWrite = useHasRole(["admin", "manager"]);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<TagRuleDto | null>(null);
  const sampleAt = useMemo(() => new Date().toISOString(), []);

  const openEdit = (r: TagRuleDto) => {
    setEditing(r);
    setOpen(true);
  };

  const columns = useMemo<ColumnDef<TagRuleDto, unknown>[]>(
    () => [
      {
        id: "name",
        header: "Name",
        enableHiding: false,
        cell: ({ row }) => (
          <span className="flex items-center gap-2 font-medium">
            {row.original.name}
            {row.original.isDefault ? <Badge variant="secondary">Default</Badge> : null}
          </span>
        ),
      },
      { id: "prefixFormat", header: "Prefix", cell: ({ row }) => <span className="font-mono text-xs">{PREFIX_FORMAT_LABELS[row.original.prefixFormat as TagPrefixFormat]?.label ?? row.original.prefixFormat ?? "None"}</span> },
      { id: "content", header: "Content", cell: ({ row }) => row.original.content || <span className="text-muted-foreground">—</span> },
      { id: "suffix", header: "Suffix", cell: ({ row }) => row.original.suffix || <span className="text-muted-foreground">—</span> },
      {
        id: "preview",
        header: "Preview (now)",
        cell: ({ row }) => (
          <TagPreview prefixFormat={row.original.prefixFormat as TagPrefixFormat} content={row.original.content} suffix={row.original.suffix} startsAt={sampleAt} compact />
        ),
      },
      { id: "updatedAt", header: "Updated", cell: ({ row }) => formatDateTime(row.original.updatedAt) },
      ...(canWrite ? [{ id: "actions", header: "", enableHiding: false, size: 48, cell: ({ row }) => <RuleActions rule={row.original} onEdit={openEdit} /> } satisfies ColumnDef<TagRuleDto, unknown>] : []),
    ],
    [canWrite, sampleAt],
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Webinar tag rules"
        description="How the webinar tag is built from the start date: prefix (date format) + content + suffix. The default rule applies to webinars without an explicit rule."
        actions={
          canWrite ? (
            <Button size="sm" onClick={() => { setEditing(null); setOpen(true); }}>
              <Plus className="size-4" /> New rule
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
        getRowId={(r) => r.id}
        onRowClick={canWrite ? openEdit : undefined}
        initialColumnVisibility={{ updatedAt: false }}
        emptyState={<EmptyState icon={Tags} title="No tag rules" description="Create a rule so webinars get a date-based tag automatically." className="border-0" />}
      />
      <TagRuleDialog open={open} onOpenChange={setOpen} rule={editing} />
    </div>
  );
}
