"use client";

import { useMemo, useState } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { MoreHorizontal, Pencil, Plus, Puzzle, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { errorMessage } from "@/lib/api/problem";
import { formatDateTime } from "@/lib/format/date";
import { useDeleteMetaApp, useMetaApps } from "@/features/meta-apps/hooks";
import type { MetaAppDto } from "@/features/meta-apps/api";
import { DataTable } from "@/components/data-table";
import { PageHeader } from "@/components/page-header";
import { ProblemError } from "@/components/problem-error";
import { EmptyState } from "@/components/empty-state";
import { CopyButton } from "@/components/copy-button";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { MetaAppDialog } from "./meta-app-dialog";

function Secret({ value, label }: { value: string; label: string }) {
  return (
    <div className="flex items-center gap-1">
      <code className="max-w-56 truncate rounded bg-muted px-1.5 py-0.5 font-mono text-xs">{value}</code>
      <CopyButton value={value} label={label} />
    </div>
  );
}

export function MetaAppsPage() {
  const q = useMetaApps();
  const del = useDeleteMetaApp();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<MetaAppDto | null>(null);
  const [deleting, setDeleting] = useState<MetaAppDto | null>(null);

  const columns = useMemo<ColumnDef<MetaAppDto, unknown>[]>(
    () => [
      {
        id: "name", header: "App", enableHiding: false,
        cell: ({ row }) => (
          <div>
            <p className="font-medium">{row.original.name}</p>
            <p className="font-mono text-xs text-muted-foreground">{row.original.slug}{row.original.appId ? ` · ${row.original.appId}` : ""}</p>
          </div>
        ),
      },
      { id: "webhookUrl", header: "Webhook URL", cell: ({ row }) => <Secret value={row.original.webhookUrl} label="Copy webhook URL" /> },
      { id: "verifyToken", header: "Verify token", cell: ({ row }) => <Secret value={row.original.verifyToken} label="Copy verify token" /> },
      { id: "secret", header: "App secret", cell: ({ row }) => <Badge variant={row.original.hasSecret ? "secondary" : "outline"}>{row.original.hasSecret ? "Set" : "Missing"}</Badge> },
      { id: "updatedAt", header: "Updated", cell: ({ row }) => formatDateTime(row.original.updatedAt) },
      {
        id: "actions", header: "", enableHiding: false, size: 48,
        cell: ({ row }) => (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${row.original.name}`}><MoreHorizontal className="size-4" /></Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onClick={() => { setEditing(row.original); setDialogOpen(true); }}><Pencil className="size-4" /> Edit</DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onClick={() => setDeleting(row.original)}><Trash2 className="size-4" /> Delete</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        ),
      },
    ],
    [],
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Meta apps"
        description="Register each Meta app here, then paste the webhook URL and verify token into the app's WhatsApp webhook settings."
        actions={<Button onClick={() => { setEditing(null); setDialogOpen(true); }}><Plus className="size-4" /> New Meta app</Button>}
      />
      {q.isError ? <ProblemError error={q.error} /> : null}
      <DataTable
        columns={columns}
        data={q.data ?? []}
        isLoading={q.isPending}
        getRowId={(m) => m.id}
        emptyState={<EmptyState icon={Puzzle} title="No Meta apps" description="Add the app that owns your WhatsApp Business accounts to receive delivery webhooks." className="border-0" />}
      />
      <MetaAppDialog open={dialogOpen} onOpenChange={setDialogOpen} app={editing} />
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(o) => !o && setDeleting(null)}
        title={`Delete ${deleting?.name}?`}
        description="Meta will stop being able to deliver webhooks to this URL. Apps referenced by a connection cannot be deleted."
        confirmLabel="Delete"
        destructive
        onConfirm={() => deleting && del.mutateAsync(deleting.id).then(() => toast.success("Meta app deleted")).catch((e: unknown) => toast.error(errorMessage(e)))}
      />
    </div>
  );
}
