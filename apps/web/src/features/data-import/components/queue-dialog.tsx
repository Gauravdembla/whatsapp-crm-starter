"use client";

import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";
import { ProblemError } from "@/components/problem-error";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { useQueueSheets } from "../hooks";

interface Item { sourceId: string; tab: string; startRow?: number; headerRow?: number }

/**
 * Puts tabs (or whole sheets) on the import queue. Each runs on its own, one after another; by
 * default it stops after the check so a person decides, or it can import by itself when clean.
 */
export function QueueDialog({ open, onOpenChange, items, sourceIds, onQueued }: { open: boolean; onOpenChange: (o: boolean) => void; items: Item[]; sourceIds: string[]; onQueued?: (importIds: string[]) => void }) {
  const queue = useQueueSheets();
  const [autoApply, setAutoApply] = useState(false);
  const what = items.length ? `${items.length} ${items.length === 1 ? "tab" : "tabs"}` : `${sourceIds.length} ${sourceIds.length === 1 ? "sheet" : "sheets"} (every tab)`;
  const submit = async () => {
    try {
      const r = await queue.mutateAsync({ items, sourceIds, autoApply });
      const skipped = r.skipped.length ? ` · ${r.skipped.length} skipped (already in the queue)` : "";
      toast.success(`Reading ${r.queued.length} ${r.queued.length === 1 ? "tab" : "tabs"}; nothing is imported until you say so${skipped}`, { action: { label: "Open queue", onClick: () => { window.location.href = "/data-import/queue"; } } });
      onOpenChange(false);
      onQueued?.(r.queued.map((x) => x.importId));
    } catch {
      /* ProblemError */
    }
  };
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!queue.isPending) { onOpenChange(o); queue.reset(); } }}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Read &amp; check {what}</DialogTitle>
          <DialogDescription>
            This reads the tab and checks every row (customers, unsubscribed numbers, duplicates, bad phones). <strong>Nothing is added to the CRM</strong> until you press Import on the review page, and you can cancel at any point before that.
            Tabs are read one after another, each taking only the rows after its last import. A sheet that has never been mapped stops after reading so you can map it once.
          </DialogDescription>
        </DialogHeader>
        <div className="flex items-start gap-3 rounded-md border p-3">
          <Switch id="q-auto" checked={autoApply} onCheckedChange={setAutoApply} />
          <div className="space-y-1">
            <Label htmlFor="q-auto">Import by itself when the check is clean</Label>
            <p className="text-xs text-muted-foreground">Only a row that clashes with two different contacts stops it. Skipped customers, unsubscribed numbers and duplicates are fine.</p>
          </div>
        </div>
        {queue.isError ? <ProblemError error={queue.error} compact /> : null}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={queue.isPending}>Cancel</Button>
          <Button onClick={submit} disabled={queue.isPending || (!items.length && !sourceIds.length)}>{queue.isPending ? "Starting…" : "Read & check"}</Button>
        </DialogFooter>
        <p className="text-xs text-muted-foreground">You can watch progress on the <Link href="/data-import/queue" className="underline">Queue</Link> page.</p>
      </DialogContent>
    </Dialog>
  );
}
