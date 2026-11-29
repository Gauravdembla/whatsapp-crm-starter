"use client";

import { useState } from "react";
import { CONTACT_LIFECYCLES } from "@aoe/shared";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import type { BulkEditSet, ContactLifecycle } from "@/lib/api/dto";
import { errorMessage } from "@/lib/api/problem";
import { formatCount } from "@/components/stat-tile";
import { ProblemError } from "@/components/problem-error";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { TagPicker } from "@/features/contacts/components/tag-picker";
import { CustomFieldsForm, cleanCustomValues, type CustomValues } from "@/features/contacts/components/custom-field-input";
import { LIFECYCLE_LABEL } from "@/features/contacts/components/lifecycle-badge";
import { useCustomFields } from "@/features/contacts/reference";
import type { BulkTarget } from "../api";
import { useBulkAction, type TrackedBulkJob } from "../hooks";

export interface BulkDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  target: BulkTarget;
  /** Human size of the target for the confirmation copy. */
  count: number | null;
  countIsExact: boolean;
  onStarted: (job: TrackedBulkJob) => void;
}

const scope = (count: number | null, exact: boolean) => (count === null ? "the selected contacts" : `${formatCount(count, !exact)} contact${count === 1 ? "" : "s"}`);

function useRun(p: BulkDialogProps) {
  const m = useBulkAction();
  const run = async (input: Parameters<typeof m.mutateAsync>[0]) => {
    try {
      const job = await m.mutateAsync(input);
      p.onStarted(job);
      p.onOpenChange(false);
      toast.success("Job started", { description: "Progress is shown above the table." });
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
  return { run, isPending: m.isPending, error: m.error, reset: m.reset };
}

export function BulkTagDialog(p: BulkDialogProps) {
  const [tags, setTags] = useState<string[]>([]);
  const [mode, setMode] = useState<"add" | "remove">("add");
  const { run, isPending, error } = useRun(p);
  return (
    <Dialog open={p.open} onOpenChange={p.onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{mode === "add" ? "Add tags" : "Remove tags"}</DialogTitle>
          <DialogDescription>Applies to {scope(p.count, p.countIsExact)}.</DialogDescription>
        </DialogHeader>
        <Tabs value={mode} onValueChange={(v) => setMode(v as "add" | "remove")}>
          <TabsList>
            <TabsTrigger value="add">Add</TabsTrigger>
            <TabsTrigger value="remove">Remove</TabsTrigger>
          </TabsList>
        </Tabs>
        <TagPicker value={tags} onChange={setTags} allowNew={mode === "add"} />
        {error ? <ProblemError error={error} compact /> : null}
        <DialogFooter>
          <Button variant="outline" onClick={() => p.onOpenChange(false)}>
            Cancel
          </Button>
          <Button disabled={!tags.length || isPending} onClick={() => run({ action: "tag", target: p.target, tags, mode, label: `${mode === "add" ? "Adding" : "Removing"} ${tags.length} tag${tags.length === 1 ? "" : "s"}` })}>
            {isPending ? <Loader2 className="size-4 animate-spin" /> : null} {mode === "add" ? "Add tags" : "Remove tags"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function BulkEditDialog(p: BulkDialogProps) {
  const defs = useCustomFields();
  const [lifecycle, setLifecycle] = useState<ContactLifecycle | "">("");
  const [values, setValues] = useState<CustomValues>({});
  const { run, isPending, error } = useRun(p);
  const customFields = cleanCustomValues(values);
  const set: BulkEditSet = { ...(lifecycle ? { lifecycle } : {}), ...(Object.keys(customFields).length ? { customFields } : {}) };
  const hasChange = Object.keys(set).length > 0;
  return (
    <Dialog open={p.open} onOpenChange={p.onOpenChange}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Edit fields</DialogTitle>
          <DialogDescription>Only the fields you change are written to {scope(p.count, p.countIsExact)}. Clearing a field removes its value.</DialogDescription>
        </DialogHeader>
        <div className="space-y-1.5">
          <Label htmlFor="bulk-lifecycle">Lifecycle</Label>
          <Select value={lifecycle || "__keep__"} onValueChange={(v) => setLifecycle(v === "__keep__" ? "" : (v as ContactLifecycle))}>
            <SelectTrigger id="bulk-lifecycle" className="w-full sm:w-64">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="__keep__">Keep as is</SelectItem>
              {CONTACT_LIFECYCLES.map((l) => (
                <SelectItem key={l} value={l}>
                  {LIFECYCLE_LABEL[l]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <CustomFieldsForm defs={defs.data ?? []} error={defs.error} values={values} onChange={setValues} idPrefix="bulk-cf" />
        {error ? <ProblemError error={error} compact /> : null}
        <DialogFooter>
          <Button variant="outline" onClick={() => p.onOpenChange(false)}>
            Cancel
          </Button>
          <Button disabled={!hasChange || isPending} onClick={() => run({ action: "edit", target: p.target, set, label: "Editing fields" })}>
            {isPending ? <Loader2 className="size-4 animate-spin" /> : null} Apply changes
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function BulkLifecycleDialog(p: BulkDialogProps) {
  const [lifecycle, setLifecycle] = useState<ContactLifecycle>("customer");
  const { run, isPending, error } = useRun(p);
  return (
    <Dialog open={p.open} onOpenChange={p.onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Change lifecycle</DialogTitle>
          <DialogDescription>Moves {scope(p.count, p.countIsExact)} to the chosen list.</DialogDescription>
        </DialogHeader>
        <Select value={lifecycle} onValueChange={(v) => setLifecycle(v as ContactLifecycle)}>
          <SelectTrigger className="w-full" aria-label="Lifecycle">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {CONTACT_LIFECYCLES.map((l) => (
              <SelectItem key={l} value={l}>
                {LIFECYCLE_LABEL[l]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {error ? <ProblemError error={error} compact /> : null}
        <DialogFooter>
          <Button variant="outline" onClick={() => p.onOpenChange(false)}>
            Cancel
          </Button>
          <Button disabled={isPending} onClick={() => run({ action: "lifecycle", target: p.target, lifecycle, label: `Moving to ${LIFECYCLE_LABEL[lifecycle]}` })}>
            {isPending ? <Loader2 className="size-4 animate-spin" /> : null} Change lifecycle
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function BulkSuppressDialog(p: BulkDialogProps) {
  const [reason, setReason] = useState("");
  const { run, isPending, error } = useRun(p);
  return (
    <Dialog open={p.open} onOpenChange={p.onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Suppress contacts</DialogTitle>
          <DialogDescription>Adds the phone and email of {scope(p.count, p.countIsExact)} to the suppression list. They will not receive campaigns until restored.</DialogDescription>
        </DialogHeader>
        <div className="space-y-1.5">
          <Label htmlFor="bulk-suppress-reason">Reason (optional)</Label>
          <Textarea id="bulk-suppress-reason" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Asked to stop on 21 Sep" rows={2} />
        </div>
        {error ? <ProblemError error={error} compact /> : null}
        <DialogFooter>
          <Button variant="outline" onClick={() => p.onOpenChange(false)}>
            Cancel
          </Button>
          <Button variant="destructive" disabled={isPending} onClick={() => run({ action: "suppress", target: p.target, reason: reason.trim() || undefined, label: "Suppressing contacts" })}>
            {isPending ? <Loader2 className="size-4 animate-spin" /> : null} Suppress
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const DELETE_WORD = "DELETE";

export function BulkDeleteDialog(p: BulkDialogProps) {
  const [typed, setTyped] = useState("");
  const { run, isPending, error } = useRun(p);
  return (
    <Dialog open={p.open} onOpenChange={(o) => (setTyped(""), p.onOpenChange(o))}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Delete contacts</DialogTitle>
          <DialogDescription>
            Deletes {scope(p.count, p.countIsExact)}. They are hidden from lists and campaigns, and can be restored (one at a time). Type <span className="font-mono font-semibold">{DELETE_WORD}</span> to confirm.
          </DialogDescription>
        </DialogHeader>
        <Input value={typed} onChange={(e) => setTyped(e.target.value)} placeholder={DELETE_WORD} aria-label="Type DELETE to confirm" autoComplete="off" />
        {error ? <ProblemError error={error} compact /> : null}
        <DialogFooter>
          <Button variant="outline" onClick={() => p.onOpenChange(false)}>
            Cancel
          </Button>
          <Button variant="destructive" disabled={typed !== DELETE_WORD || isPending} onClick={() => run({ action: "delete", target: p.target, label: "Deleting contacts" })}>
            {isPending ? <Loader2 className="size-4 animate-spin" /> : null} Delete
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
