"use client";

import Link from "next/link";
import type { ColumnDef } from "@tanstack/react-table";
import type { ContactPartialDto, CustomFieldDto } from "@/lib/api/dto";
import { formatDate, formatDateTime, formatRelative } from "@/lib/format/date";
import { formatPhone } from "@/lib/format/phone";
import { formatCount } from "@/components/stat-tile";
import type { ColumnMeta } from "../column-prefs";
import { LifecycleBadge, TagChip } from "./lifecycle-badge";

export type ContactRow = ContactPartialDto;

/** DTO fields the table always requests, whatever columns are visible. */
export const BASE_FIELDS = ["id", "name", "phone", "whatsapp", "email", "lifecycle", "tags", "suppressed", "waBatchLabel", "lastWaExportAt", "waExportCount", "createdAt", "updatedAt"];

export function fieldsFor(visible: string[]): string[] {
  return [...BASE_FIELDS, ...visible.filter((v) => v.startsWith("cf."))];
}

const cfValue = (v: unknown, def: CustomFieldDto | undefined) => {
  if (v === null || v === undefined || v === "") return <span className="text-muted-foreground">—</span>;
  if (typeof v === "boolean") return v ? "Yes" : "No";
  if (def?.type === "date") return formatDate(String(v));
  if (def?.type === "datetime") return formatDateTime(String(v));
  return <span className="block max-w-56 truncate" title={String(v)}>{String(v)}</span>;
};

export function buildContactColumns(visible: string[], all: ColumnMeta[], customFields: CustomFieldDto[]): ColumnDef<ContactRow, unknown>[] {
  const defs = new Map(customFields.map((d) => [d.key, d]));
  const byId = new Map(all.map((c) => [c.id, c]));
  return visible
    .map((id) => byId.get(id))
    .filter((c): c is ColumnMeta => c !== undefined)
    .map((c) => (c.customFieldKey ? customColumn(c, defs.get(c.customFieldKey)) : SYSTEM[c.id] ?? { id: c.id, header: c.label, cell: () => null }));
}

function customColumn(c: ColumnMeta, def: CustomFieldDto | undefined): ColumnDef<ContactRow, unknown> {
  return { id: c.id, header: c.label, cell: ({ row }) => cfValue(row.original.customFields?.[c.customFieldKey as string], def) };
}

const SYSTEM: Record<string, ColumnDef<ContactRow, unknown>> = {
  name: {
    id: "name",
    header: "Name",
    size: 220,
    cell: ({ row }) => (
      <Link href={`/contacts/${row.original.id}`} className="block max-w-56 truncate font-medium hover:underline" onClick={(e) => e.stopPropagation()}>
        {row.original.name || <span className="font-normal text-muted-foreground">Unnamed</span>}
      </Link>
    ),
  },
  phone: { id: "phone", header: "Phone", size: 160, cell: ({ row }) => <span className="tabular-nums whitespace-nowrap">{formatPhone(row.original.phone)}</span> },
  email: { id: "email", header: "Email", size: 220, cell: ({ row }) => <span className="block max-w-56 truncate" title={row.original.email ?? undefined}>{row.original.email ?? "—"}</span> },
  lifecycle: { id: "lifecycle", header: "Lifecycle", size: 120, cell: ({ row }) => (row.original.lifecycle ? <LifecycleBadge lifecycle={row.original.lifecycle} /> : null) },
  tags: {
    id: "tags",
    header: "Tags",
    size: 220,
    cell: ({ row }) => (
      <div className="flex max-w-64 flex-wrap gap-1">
        {(row.original.tags ?? []).slice(0, 3).map((t) => (
          <TagChip key={t.id} name={t.name} color={t.color} />
        ))}
        {(row.original.tags?.length ?? 0) > 3 ? <span className="text-xs text-muted-foreground">+{(row.original.tags?.length ?? 0) - 3}</span> : null}
      </div>
    ),
  },
  waBatchLabel: { id: "waBatchLabel", header: "Batch label", cell: ({ row }) => row.original.waBatchLabel ?? <span className="text-muted-foreground">—</span> },
  lastWaExportAt: { id: "lastWaExportAt", header: "Last exported", cell: ({ row }) => <span title={formatDateTime(row.original.lastWaExportAt)}>{formatRelative(row.original.lastWaExportAt, "Never")}</span> },
  waExportCount: { id: "waExportCount", header: "Export count", size: 100, cell: ({ row }) => <span className="tabular-nums">{formatCount(row.original.waExportCount ?? 0)}</span> },
  suppressed: { id: "suppressed", header: "Suppressed", size: 100, cell: ({ row }) => (row.original.suppressed ? <span className="text-destructive">Yes</span> : <span className="text-muted-foreground">No</span>) },
  createdAt: { id: "createdAt", header: "Created", size: 150, cell: ({ row }) => <span className="whitespace-nowrap" title={formatDateTime(row.original.createdAt)}>{formatDate(row.original.createdAt)}</span> },
  updatedAt: { id: "updatedAt", header: "Updated", size: 150, cell: ({ row }) => <span className="whitespace-nowrap" title={formatDateTime(row.original.updatedAt)}>{formatRelative(row.original.updatedAt)}</span> },
};
