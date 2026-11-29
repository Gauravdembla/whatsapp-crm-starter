"use client";

import Link from "next/link";
import { ShieldQuestion } from "lucide-react";
import type { RepliesListResponse } from "@/lib/api/dto";
import { formatDateTime, formatRelative } from "@/lib/format/date";
import { ProblemError } from "@/components/problem-error";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useReplies } from "../hooks";

type Reply = RepliesListResponse["data"][number];

const VERDICT: Record<NonNullable<Reply["optOutCheck"]>, { label: string; className?: string }> = {
  pending: { label: "AI checking…" },
  unsubscribe: { label: "AI: unsubscribed", className: "bg-red-100 text-red-800 dark:bg-red-500/15 dark:text-red-300" },
  keep: { label: "AI: still subscribed" },
  unsure: { label: "Needs a person", className: "bg-amber-100 text-amber-900 dark:bg-amber-500/15 dark:text-amber-300" },
};

/** What happened to a reply's unsubscribe check, with the AI's reason on hover. */
export function OptOutVerdict({ reply }: { reply: Reply }) {
  if (reply.optOutCheck === null) return reply.isOptOut ? <Badge variant="secondary" className={VERDICT.unsubscribe.className}>Said stop</Badge> : null;
  const v = VERDICT[reply.optOutCheck];
  return <Badge variant="secondary" className={v.className} title={reply.optOutReason ?? undefined}>{v.label}</Badge>;
}

/**
 * Typed replies the AI could not read as clearly "stop" or "keep", or could not check at all. Nobody
 * is unsubscribed from these until a person decides, so they are listed where staff will see them.
 */
export function OptOutReview() {
  const { data, error } = useReplies({ optOutCheck: "unsure" }, true);
  const rows = data?.pages.flatMap((p) => p.data) ?? [];
  if (error) return <ProblemError error={error} title="Couldn't load the replies waiting for a person" compact />;
  if (!rows.length) return null;
  return (
    <Card className="border-amber-500/40">
      <CardContent className="space-y-3 p-4">
        <p className="flex items-start gap-2 text-sm">
          <ShieldQuestion className="mt-0.5 size-4 shrink-0 text-amber-600" aria-hidden />
          <span>
            <strong>{rows.length}{data?.pages.at(-1)?.pageInfo.hasMore ? "+" : ""} {rows.length === 1 ? "reply needs" : "replies need"} a person.</strong>{" "}
            The AI could not tell whether these people want to stop getting messages, so they are still subscribed. To unsubscribe
            someone, add their number on <Link href="/contacts/suppression" className="underline">Contacts → Suppression</Link>.
          </span>
        </p>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Reply</TableHead>
              <TableHead>Contact</TableHead>
              <TableHead>Why</TableHead>
              <TableHead>When</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r) => (
              <TableRow key={r.id}>
                <TableCell className="max-w-[20rem] whitespace-normal">{r.text}</TableCell>
                <TableCell>
                  {r.contactId ? <Link href={`/contacts/${r.contactId}`} className="underline">{r.contactName ?? "Unnamed contact"}</Link> : null}
                  <span className="text-muted-foreground block font-mono text-xs">{r.fromPhone}</span>
                </TableCell>
                <TableCell className="text-muted-foreground max-w-[18rem] whitespace-normal text-xs">{r.optOutReason}</TableCell>
                <TableCell title={formatDateTime(r.receivedAt)}>{formatRelative(r.receivedAt)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}
