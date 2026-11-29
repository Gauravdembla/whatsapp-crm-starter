"use client";

import Link from "next/link";
import { useRunDataUsed } from "@/features/batches/hooks";
import { ProblemError } from "@/components/problem-error";
import { formatCount } from "@/components/stat-tile";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

/**
 * The log of what a run took: one row per data set with how many people came from it. A chosen
 * data set that gave nobody is listed at 0, because that is exactly what the owner wants to catch.
 */
export function DataUsed({ runId, live }: { runId: string; live: boolean }) {
  const q = useRunDataUsed(runId, live);
  const d = q.data;
  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
        <CardTitle className="text-base">Data used</CardTitle>
        <span className="text-muted-foreground text-xs">
          Who came from which data set. <Link href="/campaigns/data-usage" className="underline">All days</Link>
        </span>
      </CardHeader>
      <CardContent>
        {q.isError ? <ProblemError error={q.error} title="Couldn't load which data sets this run used" compact /> : null}
        {q.isPending ? <Skeleton className="h-24 w-full" /> : null}
        {d && d.rows.length === 0 ? <p className="text-muted-foreground text-sm">{live ? "Rows appear as people are reserved." : "Nobody was reserved in this run."}</p> : null}
        {d && d.rows.length ? (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Data set</TableHead>
                <TableHead className="text-right">People</TableHead>
                <TableHead className="text-right">Share</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {d.rows.map((r) => (
                <TableRow key={r.leadSource}>
                  <TableCell className="font-medium">{r.leadSource}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatCount(r.people)}{r.requested !== null ? <span className="text-muted-foreground text-xs"> of {formatCount(r.requested)} asked</span> : null}</TableCell>
                  <TableCell className="text-right tabular-nums text-muted-foreground">{d.total ? `${Math.round((r.people / d.total) * 100)}%` : "—"}</TableCell>
                  <TableCell className="text-right">
                    {r.chosen && r.people === 0 ? <Badge variant="secondary" className="bg-amber-100 text-amber-900 dark:bg-amber-500/15 dark:text-amber-300">gave nobody</Badge> : null}
                    {!r.chosen && d.rows.some((x) => x.chosen) ? <Badge variant="outline" title="This run did not ask for this data set; these people matched another rule">not chosen</Badge> : null}
                  </TableCell>
                </TableRow>
              ))}
              <TableRow>
                <TableCell className="font-medium">Total</TableCell>
                <TableCell className="text-right font-medium tabular-nums">{formatCount(d.total)}</TableCell>
                <TableCell />
                <TableCell />
              </TableRow>
            </TableBody>
          </Table>
        ) : null}
      </CardContent>
    </Card>
  );
}
