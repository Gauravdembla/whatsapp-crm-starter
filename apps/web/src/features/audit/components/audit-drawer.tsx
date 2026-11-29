"use client";

import Link from "next/link";
import type { AuditEntryDto } from "@/lib/api/dto";
import { formatDateTime } from "@/lib/format/date";
import { entityHref } from "@/features/audit/constants";
import { CopyButton } from "@/components/copy-button";
import { Field, JsonBlock } from "@/components/json-block";
import { Badge } from "@/components/ui/badge";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";

function splitChanges(changes: Record<string, unknown> | null) {
  if (!changes) return { before: undefined, after: undefined, rest: undefined };
  const { before, after, ...rest } = changes;
  return { before, after, rest: Object.keys(rest).length ? rest : undefined };
}

export function AuditDrawer({ entry: e, onClose }: { entry: AuditEntryDto | null; onClose: () => void }) {
  const { before, after, rest } = splitChanges(e?.changes ?? null);
  const href = e ? entityHref(e.entityType, e.entityId) : null;
  return (
    <Sheet open={e !== null} onOpenChange={(o) => !o && onClose()}>
      <SheetContent className="flex w-full flex-col sm:max-w-xl">
        {e ? (
          <>
            <SheetHeader>
              <SheetTitle className="flex items-center gap-2">
                <Badge variant="outline" className="font-mono">
                  {e.action}
                </Badge>
              </SheetTitle>
              <SheetDescription>{formatDateTime(e.createdAt)} · entry #{e.id}</SheetDescription>
            </SheetHeader>
            <div className="flex-1 space-y-6 overflow-y-auto px-4">
              <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
                <Field label="Actor" value={<span>{e.actorLabel ?? (e.actorType === "system" ? "System" : "—")} <span className="text-xs capitalize text-muted-foreground">({e.actorType.replace(/_/g, " ")})</span></span>} />
                <Field label="Actor ID" value={e.actorId ? <span className="font-mono text-xs">{e.actorId}</span> : "—"} />
                <Field
                  label="Entity"
                  value={
                    e.entityType ? (
                      <span>
                        {e.entityType.replace(/_/g, " ")}{" "}
                        {e.entityId ? (
                          href ? (
                            <Link href={href} className="font-mono text-xs text-primary underline-offset-4 hover:underline">
                              {e.entityId}
                            </Link>
                          ) : (
                            <span className="font-mono text-xs">{e.entityId}</span>
                          )
                        ) : null}
                      </span>
                    ) : (
                      "—"
                    )
                  }
                  className="col-span-2"
                />
                <Field label="Request ID" value={e.requestId ? <span className="flex items-center gap-1 font-mono text-xs">{e.requestId}<CopyButton value={e.requestId} label="Copy request ID" /></span> : "—"} />
                <Field label="IP" value={e.ip ? <span className="font-mono text-xs">{e.ip}</span> : "—"} />
                {e.jobId ? <Field label="Job" value={<Link href={`/jobs?job=${e.jobId}`} className="font-mono text-xs text-primary underline-offset-4 hover:underline">{e.jobId}</Link>} className="col-span-2" /> : null}
              </dl>
              {before !== undefined || after !== undefined ? (
                <div className="grid gap-4 sm:grid-cols-2">
                  <JsonBlock title="Before" value={before} emptyText="No previous state recorded" />
                  <JsonBlock title="After" value={after} emptyText="No new state recorded" />
                </div>
              ) : null}
              {rest ? <JsonBlock title={before !== undefined || after !== undefined ? "Other details" : "Changes"} value={rest} /> : null}
              {!e.changes ? <p className="text-xs text-muted-foreground">No change details were recorded for this action.</p> : null}
            </div>
          </>
        ) : null}
      </SheetContent>
    </Sheet>
  );
}
