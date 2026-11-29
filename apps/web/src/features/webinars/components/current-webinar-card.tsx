"use client";

import { AlertTriangle, ArrowRight, CalendarClock, Lock, Timer } from "lucide-react";
import type { WebinarDto } from "@/lib/api/dto";
import { formatDateTime, formatRelative } from "@/lib/format/date";
import { formatCountdown } from "@/lib/format/ist";
import { useNow } from "@/hooks/use-now";
import { StatusBadge } from "@/components/status-badge";
import { CopyButton } from "@/components/copy-button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Field } from "@/components/json-block";
import { LinkRow } from "./link-row";
import { WebinarActions } from "./webinar-actions";

interface CurrentWebinarCardProps {
  webinar: WebinarDto;
  successor: WebinarDto | undefined;
  onEdit: (w: WebinarDto) => void;
}

export function CurrentWebinarCard({ webinar: w, successor, onEdit }: CurrentWebinarCardProps) {
  const now = useNow(15_000);
  const transitionIn = w.transitionAt ? formatCountdown(w.transitionAt as string, now) : null;
  const custom = Object.entries(w.custom ?? {});
  /** The switch-over runs as a background job; if it failed this webinar is simply still current. */
  const overdue = Boolean(w.transitionAt && w.successorId && new Date(w.transitionAt as string).getTime() < now.getTime() - 2 * 60_000);

  return (
    <Card className="gap-4">
      <CardHeader>
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="outline" className="font-mono">
            {w.programCode}
          </Badge>
          <StatusBadge status="current" />
          {w.tag ? (
            <Badge variant="secondary" className="max-w-full gap-1 font-mono">
              {w.tagLocked ? <Lock className="size-3" aria-label="Tag locked" /> : null}
              <span className="truncate">{w.tag}</span>
            </Badge>
          ) : null}
          {w.tag ? <CopyButton value={w.tag} label="Copy tag" /> : null}
        </div>
        <CardTitle className="text-lg">{w.programName ?? "Untitled webinar"}</CardTitle>
        <CardDescription>
          {w.dayLabel && w.dateLabel ? `${w.dayLabel}, ${w.dateLabel} · ${w.timeLabel} IST` : "No start time set"}
          {w.eventType ? ` · ${w.eventType}` : ""}
          {w.duration ? ` · ${w.duration}` : ""}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid gap-3 rounded-md bg-muted/40 p-3 sm:grid-cols-2">
          <div className="flex items-start gap-2">
            <Timer className="mt-0.5 size-4 text-muted-foreground" aria-hidden />
            <Field
              label="Transition"
              value={
                w.transitionAt ? (
                  <span title={formatDateTime(w.transitionAt as string)}>
                    <span className="font-medium tabular-nums">{transitionIn}</span>
                    <span className="text-xs text-muted-foreground"> · {formatDateTime(w.transitionAt as string)}</span>
                  </span>
                ) : (
                  <span className="text-muted-foreground">Not scheduled</span>
                )
              }
            />
          </div>
          <div className="flex items-start gap-2">
            <ArrowRight className="mt-0.5 size-4 text-muted-foreground" aria-hidden />
            <Field
              label="Successor"
              value={
                successor ? (
                  <span>
                    {successor.programName ?? successor.programCode}
                    {successor.dateLabel ? <span className="text-xs text-muted-foreground"> · {successor.dateLabel}</span> : null}
                  </span>
                ) : w.successorId ? (
                  <span className="font-mono text-xs">{w.successorId.slice(0, 8)}</span>
                ) : (
                  <span className="text-muted-foreground">None</span>
                )
              }
            />
          </div>
          {overdue ? (
            <p role="alert" className="flex items-start gap-1.5 text-xs text-destructive sm:col-span-2">
              <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
              <span>
                The switch-over to the successor was due {formatRelative(w.transitionAt as string)} but hasn&apos;t happened. Use <strong>Promote successor</strong> to do it now, and tell the CRM team.
              </span>
            </p>
          ) : null}
          {w.transitionAt && !w.successorId ? (
            <p className="flex items-center gap-1.5 text-xs text-amber-700 sm:col-span-2 dark:text-amber-400">
              <CalendarClock className="size-3.5" aria-hidden /> A transition time is set but no successor is chosen, so nothing will happen at that time.
            </p>
          ) : null}
        </div>
        <div className="space-y-1.5">
          <LinkRow label="Registration" href={w.registrationLink} />
          <LinkRow label="Joining" href={w.joiningLink} />
          <LinkRow label="WhatsApp group" href={w.waGroupLink} />
          {w.waGroupName ? (
            <div className="flex items-center gap-2 text-sm">
              <span className="w-28 shrink-0 text-xs text-muted-foreground">Group name</span>
              <span className="truncate">{w.waGroupName}</span>
              <CopyButton value={w.waGroupName} label="Copy group name" />
            </div>
          ) : null}
          {w.webinarId ? (
            <div className="flex items-center gap-2 text-sm">
              <span className="w-28 shrink-0 text-xs text-muted-foreground">Webinar ID</span>
              <span className="truncate font-mono text-xs">{w.webinarId}</span>
              <CopyButton value={w.webinarId} label="Copy webinar ID" />
            </div>
          ) : null}
        </div>
        {custom.length ? (
          <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm sm:grid-cols-3">
            {custom.map(([k, v]) => (
              <Field key={k} label={k} value={<span className="break-all">{typeof v === "string" ? v : JSON.stringify(v)}</span>} />
            ))}
          </dl>
        ) : null}
      </CardContent>
      <CardFooter className="justify-between gap-2">
        <span className="text-xs text-muted-foreground" title={formatDateTime(w.updatedAt as string)}>
          Updated {formatDateTime(w.updatedAt as string)}
        </span>
        <WebinarActions webinar={w} onEdit={onEdit} variant="buttons" />
      </CardFooter>
    </Card>
  );
}
