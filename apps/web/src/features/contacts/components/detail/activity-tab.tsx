"use client";

import { useState } from "react";
import { ACTIVITY_TYPES } from "@aoe/shared";
import { Activity, Ban, BookOpen, Download, FileEdit, IndianRupee, Loader2, MessageSquare, Repeat, StickyNote, Tag, Upload, type LucideIcon } from "lucide-react";
import type { ActivityDto, ActivityType } from "@/lib/api/dto";
import { formatDateTime, formatRelative } from "@/lib/format/date";
import { EmptyState } from "@/components/empty-state";
import { ProblemError } from "@/components/problem-error";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { useActivities } from "../../hooks";

const ICON: Record<ActivityType, LucideIcon> = {
  note_added: StickyNote, tag_added: Tag, tag_removed: Tag, field_changed: FileEdit, lifecycle_changed: Repeat, suppressed: Ban, unsuppressed: Ban,
  exported_to_campaign: Download, imported: Upload, course_enrolled: BookOpen, wa_message_status: MessageSquare, wa_inbound: MessageSquare,
  payment: IndianRupee, custom: Activity,
};
const TYPE_LABEL: Record<ActivityType, string> = {
  note_added: "Note added", tag_added: "Tag added", tag_removed: "Tag removed", field_changed: "Details changed", lifecycle_changed: "Lifecycle changed",
  suppressed: "Suppressed", unsuppressed: "Suppression removed", exported_to_campaign: "Added to a campaign", imported: "Imported",
  course_enrolled: "Enrolled in a course", wa_message_status: "WhatsApp delivery update", wa_inbound: "WhatsApp reply", payment: "Payment", custom: "Other",
};
const ACTOR_LABEL: Record<string, string> = {
  user: "a team member", api_key: "an integration (API key)", system: "the CRM", legacy_import: "the old CRM import",
};
const ALL = "all";
const readable = (t: string) => t.replace(/^cf\./, "").replace(/[_.]+/g, " ").trim().replace(/^\w/, (c) => c.toUpperCase());
const label = (t: string) => TYPE_LABEL[t as ActivityType] ?? readable(t);

function changes(a: ActivityDto): string | null {
  const d = a.data;
  if (!d || typeof d !== "object") return null;
  const c = (d as { changes?: Record<string, [unknown, unknown]> }).changes;
  if (!c) return null;
  return Object.entries(c)
    .map(([k, [from, to]]) => `${readable(k)}: ${from ?? "—"} → ${to ?? "—"}`)
    .join(" · ");
}

export function ActivityTab({ contactId }: { contactId: string }) {
  const [type, setType] = useState<string>(ALL);
  const q = useActivities(contactId, type === ALL ? undefined : (type as ActivityType));
  const rows = q.data?.pages.flatMap((p) => p.data) ?? [];
  const hasMore = q.data?.pages.at(-1)?.pageInfo.hasMore ?? false;

  return (
    <div className="space-y-4">
      <Select value={type} onValueChange={setType}>
        <SelectTrigger className="w-52" size="sm" aria-label="Filter by type">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL}>All activity</SelectItem>
          {ACTIVITY_TYPES.map((t) => (
            <SelectItem key={t} value={t}>
              {label(t)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {q.isError ? <ProblemError error={q.error} /> : null}
      {q.isPending ? (
        <div className="space-y-3">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-12 w-full" />
          ))}
        </div>
      ) : rows.length === 0 ? (
        q.isError ? null : <EmptyState icon={Activity} title="No activity yet" description="Edits, tags, notes, imports and campaign exports show up here." />
      ) : (
        <ol className="relative space-y-4 border-l pl-6">
          {rows.map((a) => {
            const Icon = ICON[a.type] ?? Activity;
            const diff = changes(a);
            return (
              <li key={a.id} className="relative">
                <span className="absolute -left-[31px] flex size-6 items-center justify-center rounded-full border bg-background text-muted-foreground">
                  <Icon className="size-3.5" aria-hidden />
                </span>
                <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                  <p className="text-sm font-medium">{a.title}</p>
                  <time className="text-xs text-muted-foreground" title={formatDateTime(a.occurredAt)}>
                    {formatRelative(a.occurredAt)}
                  </time>
                </div>
                {a.description ? <p className="mt-0.5 text-sm text-muted-foreground whitespace-pre-wrap">{a.description}</p> : null}
                {diff ? <p className="mt-0.5 text-xs text-muted-foreground">{diff}</p> : null}
                <p className="mt-0.5 text-[11px] text-muted-foreground">
                  {label(a.type)} · by {ACTOR_LABEL[a.actorType] ?? readable(a.actorType).toLowerCase()}
                </p>
              </li>
            );
          })}
        </ol>
      )}
      {hasMore ? (
        <Button variant="outline" size="sm" onClick={() => q.fetchNextPage()} disabled={q.isFetchingNextPage}>
          {q.isFetchingNextPage ? <Loader2 className="size-4 animate-spin" /> : null} Load older
        </Button>
      ) : null}
    </div>
  );
}
