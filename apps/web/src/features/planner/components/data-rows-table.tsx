"use client";

import { useState } from "react";
import { Ban, Lock, MoreHorizontal, Pin } from "lucide-react";
import { formatCount } from "@/components/stat-tile";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { DataRow } from "../hooks";

const TIER: Record<DataRow["tier"], { label: string; className: string }> = {
  proven: { label: "Proven", className: "bg-emerald-100 text-emerald-900 dark:bg-emerald-500/15 dark:text-emerald-300" },
  sales: { label: "Sells", className: "bg-sky-100 text-sky-900 dark:bg-sky-500/15 dark:text-sky-300" },
  test: { label: "Test", className: "bg-amber-100 text-amber-900 dark:bg-amber-500/15 dark:text-amber-300" },
  rest: { label: "Resting", className: "bg-muted text-muted-foreground" },
  fill: { label: "To fill the day", className: "bg-orange-100 text-orange-900 dark:bg-orange-500/15 dark:text-orange-300" },
  rule: { label: "Your rule", className: "bg-violet-100 text-violet-900 dark:bg-violet-500/15 dark:text-violet-300" },
  manual: { label: "Added", className: "bg-violet-100 text-violet-900 dark:bg-violet-500/15 dark:text-violet-300" },
};

export type DataRuleAction = "never" | "always" | "max";

interface Props {
  rows: DataRow[];
  editable: boolean;
  onChange: (source: string, patch: Partial<Pick<DataRow, "take" | "use" | "note">>) => void;
  onRule: (row: DataRow, action: DataRuleAction) => void;
  /** Untick every row, to build the day by hand from a blank page. */
  onUntickAll: () => void;
}

/** Suggested data sets: tick to use, change how many, say why; the menu turns a decision into a standing rule. */
export function DataRowsTable({ rows, editable, onChange, onRule, onUntickAll }: Props) {
  const [showResting, setShowResting] = useState(false);
  const [query, setQuery] = useState("");
  const needle = query.trim().toLowerCase();
  // A search looks through every data set, resting ones included.
  const shown = needle ? rows.filter((r) => r.label.toLowerCase().includes(needle))
    : showResting ? rows : rows.filter((r) => r.use || r.suggested > 0 || r.tier === "rule" || r.tier === "manual");
  const hidden = rows.length - shown.length;
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find a data set (e.g. GM-FWB)" aria-label="Find a data set" className="h-8 w-72" />
        <Button size="sm" variant="outline" disabled={!editable || !rows.some((r) => r.use)} onClick={onUntickAll}>Untick all (build it yourself)</Button>
      </div>
      <div className="overflow-x-auto rounded-md border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-10">Use</TableHead>
              <TableHead>Data set</TableHead>
              <TableHead className="text-right">Available</TableHead>
              <TableHead className="text-right">Sales (60 days)</TableHead>
              <TableHead className="w-32 text-right">Take</TableHead>
              <TableHead className="min-w-72">Why</TableHead>
              <TableHead className="min-w-48">Your note</TableHead>
              <TableHead className="w-10" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {shown.map((r) => (
              <TableRow key={r.source} className={r.use ? undefined : "opacity-60"}>
                <TableCell>
                  <Checkbox checked={r.use} disabled={!editable} aria-label={`Use ${r.label}`}
                    onCheckedChange={(on) => onChange(r.source, { use: on === true, take: on === true && r.take === 0 ? Math.min(r.available, 1000) : r.take })} />
                </TableCell>
                <TableCell>
                  <div className="font-medium">{r.label}</div>
                  <Badge variant="secondary" className={TIER[r.tier].className}>{TIER[r.tier].label}</Badge>
                </TableCell>
                <TableCell className="text-right tabular-nums">{formatCount(r.available)}</TableCell>
                <TableCell className="text-right text-xs tabular-nums">
                  {r.stats.sent60 ? <>{formatCount(r.stats.sales60)} from {formatCount(r.stats.sent60)} sent{r.stats.salesPer1000Sent !== null ? <span className="text-muted-foreground block">{r.stats.salesPer1000Sent.toFixed(2)} per 1,000</span> : null}</> : <span className="text-muted-foreground">not sent</span>}
                </TableCell>
                <TableCell className="text-right">
                  <Input type="number" min={0} max={r.available} value={r.take} disabled={!editable} aria-label={`How many from ${r.label}`} className="h-8 text-right tabular-nums"
                    onChange={(e) => { const n = Math.max(0, Math.min(r.available, Number(e.target.value) || 0)); onChange(r.source, { take: n, use: n > 0 }); }} />
                  {editable && r.take < r.available ? <button type="button" className="text-xs underline" onClick={() => onChange(r.source, { take: r.available, use: true })}>take all</button> : null}
                  {r.take !== r.suggested ? <span className="text-muted-foreground block whitespace-nowrap text-xs">suggested {formatCount(r.suggested)}</span> : null}
                </TableCell>
                <TableCell className="text-xs">{r.reason}</TableCell>
                <TableCell>
                  <Input value={r.note ?? ""} disabled={!editable} placeholder="Why you changed it" aria-label={`Note for ${r.label}`} className="h-8 text-xs"
                    onChange={(e) => onChange(r.source, { note: e.target.value || null })} />
                </TableCell>
                <TableCell>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild><Button variant="ghost" size="icon" className="size-8" aria-label={`Rules for ${r.label}`}><MoreHorizontal className="size-4" /></Button></DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem onSelect={() => onRule(r, "never")}><Ban className="mr-2 size-4" />Never suggest {r.label}</DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => onRule(r, "always")}><Pin className="mr-2 size-4" />Always use it ({formatCount(r.take || r.available)})</DropdownMenuItem>
                      <DropdownMenuItem disabled={!r.take} onSelect={() => onRule(r, "max")}><Lock className="mr-2 size-4" />Never more than {formatCount(r.take)}</DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      {needle ? null : hidden > 0 || showResting ? (
        <Button variant="link" size="sm" className="px-0" onClick={() => setShowResting((v) => !v)}>
          {showResting ? "Hide resting data sets" : `Show ${formatCount(hidden)} resting data sets`}
        </Button>
      ) : null}
    </div>
  );
}
