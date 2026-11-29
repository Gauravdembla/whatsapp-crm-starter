"use client";

import { useState } from "react";
import { X } from "lucide-react";
import { toast } from "sonner";
import { errorMessage } from "@/lib/api/problem";
import { formatDateTime } from "@/lib/format/date";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { useDeletePlan, type PlanListItem } from "../hooks";

const STATUS: Record<string, string> = { building: "building…", ready: "ready", failed: "failed", used: "used", discarded: "set aside" };

/** The recent plans; any of them can be deleted from the page (the owner, 7 Oct 2026). */
export function PlanChips({ plans, current, onPick }: { plans: PlanListItem[]; current: string | null; onPick: (id: string) => void }) {
  const remove = useDeletePlan();
  // The plan stays set while the dialog closes, so its text does not change mid-animation.
  const [doomed, setDoomed] = useState<PlanListItem | null>(null);
  const [open, setOpen] = useState(false);
  const ask = (p: PlanListItem) => { setDoomed(p); setOpen(true); };
  const confirm = () => {
    if (!doomed) return;
    const tab = doomed.sheetTab;
    remove.mutate(doomed.id, { onSuccess: () => toast.success(`Plan ${tab} deleted`), onError: (e) => toast.error(errorMessage(e)) });
    setOpen(false);
  };
  return (
    <>
      <div className="flex flex-wrap gap-2" role="list" aria-label="Recent plans">
        {plans.map((p) => {
          const variant = p.id === current ? "default" : "outline";
          return (
            <div key={p.id} role="listitem" className="flex">
              <Button size="sm" variant={variant} className="rounded-r-none" onClick={() => onPick(p.id)}>
                {p.sheetTab}<Badge variant="secondary" className="ml-2">{STATUS[p.status] ?? p.status}</Badge>
                <span className="sr-only"> made {formatDateTime(p.createdAt)}</span>
              </Button>
              <Button size="sm" variant={variant} className="rounded-l-none border-l-0 px-2" aria-label={`Delete the plan ${p.sheetTab}`} title="Delete this plan"
                disabled={remove.isPending} onClick={() => ask(p)}>
                <X className="size-3.5" />
              </Button>
            </div>
          );
        })}
      </div>
      <AlertDialog open={open} onOpenChange={setOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete the plan {doomed?.sheetTab}?</AlertDialogTitle>
            <AlertDialogDescription>
              {doomed?.runId
                ? "It disappears from Plan a run. The run made from it, its batches and who was sent stay as they are on the Batches page; only this plan's WABA list can no longer be changed or written to the sheet again."
                : "It disappears from Plan a run. Nothing was made from it."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep it</AlertDialogCancel>
            <AlertDialogAction onClick={confirm} className={buttonVariants({ variant: "destructive" })}>Delete plan</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
