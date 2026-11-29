"use client";

import { useMemo, useState } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { KeyRound, Plus } from "lucide-react";
import type { ApiKeyDto } from "@/lib/api/dto";
import { formatDateTime, formatRelative } from "@/lib/format/date";
import { useApiKeys } from "@/features/api-keys/hooks";
import { apiKeyStatus } from "@/features/api-keys/constants";
import { PageHeader } from "@/components/page-header";
import { DataTable } from "@/components/data-table";
import { StatusBadge } from "@/components/status-badge";
import { EmptyState } from "@/components/empty-state";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { SwitchField } from "@/components/switch-field";
import { EventChips } from "@/features/webhooks/components/event-chips";
import { ApiKeyActions } from "./api-key-actions";
import { ApiKeyDialog } from "./api-key-dialog";

export function ApiKeysPage() {
  const q = useApiKeys();
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<ApiKeyDto | null>(null);
  const [showRevoked, setShowRevoked] = useState(false);
  const rows = useMemo(() => (q.data ?? []).filter((k) => showRevoked || !k.revokedAt), [q.data, showRevoked]);

  const openEdit = (k: ApiKeyDto) => {
    if (k.revokedAt) return;
    setEditing(k);
    setOpen(true);
  };

  const columns = useMemo<ColumnDef<ApiKeyDto, unknown>[]>(
    () => [
      { id: "name", header: "Name", enableHiding: false, cell: ({ row }) => <span className="font-medium">{row.original.name}</span> },
      { id: "prefix", header: "Prefix", cell: ({ row }) => <Badge variant="outline" className="font-mono">{row.original.prefix}…</Badge> },
      { id: "scopes", header: "Scopes", cell: ({ row }) => <EventChips events={row.original.scopes} max={3} /> },
      { id: "status", header: "Status", cell: ({ row }) => <StatusBadge status={apiKeyStatus(row.original)} /> },
      { id: "rateLimitPerMin", header: "Rate / min", cell: ({ row }) => <span className="tabular-nums">{row.original.rateLimitPerMin}</span> },
      { id: "lastUsedAt", header: "Last used", cell: ({ row }) => <span title={formatDateTime(row.original.lastUsedAt)}>{formatRelative(row.original.lastUsedAt, "Never")}</span> },
      { id: "expiresAt", header: "Expires", cell: ({ row }) => formatDateTime(row.original.expiresAt, "Never") },
      { id: "createdAt", header: "Created", cell: ({ row }) => formatDateTime(row.original.createdAt) },
      { id: "actions", header: "", enableHiding: false, size: 48, cell: ({ row }) => <ApiKeyActions apiKey={row.original} onEdit={openEdit} /> },
    ],
    [],
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="API keys"
        description="Scoped keys for integrations. The full key is shown once at creation or rotation; only its prefix is stored."
        actions={
          <Button size="sm" onClick={() => { setEditing(null); setOpen(true); }}>
            <Plus className="size-4" /> New key
          </Button>
        }
      />
      <DataTable
        error={q.error}
        onRetry={() => void q.refetch()}
        columns={columns}
        data={rows}
        isLoading={q.isPending}
        getRowId={(k) => k.id}
        onRowClick={openEdit}
        initialColumnVisibility={{ createdAt: false, rateLimitPerMin: false }}
        toolbar={
          <SwitchField id="show-revoked" label="Show revoked" checked={showRevoked} onCheckedChange={setShowRevoked} />
        }
        emptyState={<EmptyState icon={KeyRound} title="No API keys" description="Create a key for n8n, Flowmattic or any other integration." className="border-0" />}
      />
      <ApiKeyDialog open={open} onOpenChange={setOpen} apiKey={editing} />
    </div>
  );
}
