"use client";

import { useMemo, useState } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { FileText, Search, X } from "lucide-react";
import type { TemplateDto } from "@/features/connections/types";
import { useConnectionTemplates } from "@/features/connections/hooks";
import { useDebounced } from "@/hooks/use-debounced";
import { formatRelative, formatDateTime } from "@/lib/format/date";
import { DataTable } from "@/components/data-table";
import { EmptyState } from "@/components/empty-state";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { CategoryBadge, LanguageBadge, TEMPLATE_STATUSES, TemplateStatusBadge } from "./template-badges";
import { TemplatePreviewDrawer } from "./template-preview-drawer";

const ALL = "all";

interface TemplatesTableProps {
  connectionId: string | null;
  status?: string;
  onStatusChange?: (s: string) => void;
  /** Search term; pass it with `onSearchChange` to keep it in the URL, or leave both out for local state. */
  search?: string;
  onSearchChange?: (s: string) => void;
  /** Extra toolbar content (e.g. Sync button) rendered after the filters. */
  toolbarExtra?: React.ReactNode;
}

export function TemplatesTable({ connectionId, status: statusProp, onStatusChange, search: searchProp, onSearchChange, toolbarExtra }: TemplatesTableProps) {
  const [internalStatus, setInternalStatus] = useState(ALL);
  const status = statusProp ?? internalStatus;
  const setStatus = onStatusChange ?? setInternalStatus;
  const [internalSearch, setInternalSearch] = useState("");
  const search = searchProp ?? internalSearch;
  const setSearch = onSearchChange ?? setInternalSearch;
  const debouncedSearch = useDebounced(search, 300);
  const [preview, setPreview] = useState<TemplateDto | null>(null);
  const q = useConnectionTemplates(connectionId, status === ALL ? {} : { status });

  const rows = useMemo(() => {
    const all = q.data ?? [];
    const s = debouncedSearch.trim().toLowerCase();
    return s ? all.filter((t) => t.name.toLowerCase().includes(s) || (t.bodyText ?? "").toLowerCase().includes(s)) : all;
  }, [q.data, debouncedSearch]);

  const columns = useMemo<ColumnDef<TemplateDto, unknown>[]>(
    () => [
      {
        id: "name", header: "Template", enableHiding: false,
        cell: ({ row }) => (
          <div className="min-w-0 max-w-md">
            <p className="font-mono text-sm font-medium">{row.original.name}</p>
            <p className="line-clamp-1 text-xs text-muted-foreground">{row.original.bodyText ?? "No body"}</p>
          </div>
        ),
      },
      { id: "status", header: "Status", cell: ({ row }) => <TemplateStatusBadge status={row.original.status} /> },
      { id: "category", header: "Category", cell: ({ row }) => <CategoryBadge category={row.original.category} /> },
      { id: "language", header: "Language", cell: ({ row }) => <LanguageBadge language={row.original.language} /> },
      { id: "header", header: "Header", cell: ({ row }) => <span className="capitalize text-muted-foreground">{row.original.headerFormat.toLowerCase()}</span> },
      {
        id: "params", header: "Params",
        cell: ({ row }) => {
          const t = row.original;
          const btn = t.buttons.filter((b) => b.has_param).length;
          return <span className="tabular-nums text-muted-foreground">{t.bodyParamCount} body{t.headerParamCount ? ` · ${t.headerParamCount} header` : ""}{btn ? ` · ${btn} button` : ""}</span>;
        },
      },
      { id: "syncedAt", header: "Synced", cell: ({ row }) => <span title={formatDateTime(row.original.syncedAt)}>{formatRelative(row.original.syncedAt)}</span> },
    ],
    [],
  );

  return (
    <>
      <DataTable
        error={q.error}
        onRetry={() => void q.refetch()}
        columns={columns}
        data={rows}
        isLoading={connectionId !== null && q.isPending}
        getRowId={(t) => t.id}
        onRowClick={setPreview}
        toolbar={
          <>
            <div className="relative min-w-56 flex-1 sm:max-w-sm">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
              <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search name or message body" className="pl-8" aria-label="Search templates" />
              {search ? (
                <button type="button" aria-label="Clear search" className="absolute top-1/2 right-2 -translate-y-1/2 text-muted-foreground hover:text-foreground" onClick={() => setSearch("")}>
                  <X className="size-4" />
                </button>
              ) : null}
            </div>
            <Select value={status} onValueChange={setStatus}>
              <SelectTrigger className="w-36" size="sm" aria-label="Filter by status"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>All statuses</SelectItem>
                {TEMPLATE_STATUSES.map((s) => <SelectItem key={s} value={s} className="capitalize">{s.toLowerCase()}</SelectItem>)}
              </SelectContent>
            </Select>
            {toolbarExtra}
          </>
        }
        emptyState={
          <EmptyState
            icon={debouncedSearch.trim() ? Search : FileText}
            title={connectionId === null ? "Pick a connection" : debouncedSearch.trim() ? "No templates match" : "No templates cached"}
            description={
              connectionId === null
                ? "Templates are cached per sender number."
                : debouncedSearch.trim()
                  ? "Try a different template name or message body."
                  : "Run a sync to pull templates from Meta for this connection."
            }
            action={debouncedSearch.trim() ? <Button variant="outline" size="sm" onClick={() => setSearch("")}>Clear search</Button> : undefined}
            className="border-0"
          />
        }
      />
      <TemplatePreviewDrawer template={preview} onClose={() => setPreview(null)} />
    </>
  );
}
