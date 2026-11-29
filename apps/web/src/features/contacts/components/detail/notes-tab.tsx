"use client";

import { useState } from "react";
import { Loader2, Pin, PinOff, StickyNote, Trash2 } from "lucide-react";
import { toast } from "sonner";
import type { NoteDto } from "@/lib/api/dto";
import { errorMessage } from "@/lib/api/problem";
import { formatDateTime, formatRelative } from "@/lib/format/date";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { EmptyState } from "@/components/empty-state";
import { ProblemError } from "@/components/problem-error";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { useCreateNote, useDeleteNote, useNotes, usePatchNote } from "../../hooks";

export function NotesTab({ contactId }: { contactId: string }) {
  const q = useNotes(contactId);
  const create = useCreateNote(contactId);
  const [body, setBody] = useState("");
  const [pinned, setPinned] = useState(false);

  const submit = () =>
    create
      .mutateAsync({ body: body.trim(), pinned })
      .then(() => {
        setBody("");
        setPinned(false);
        toast.success("Note added");
      })
      .catch((e: unknown) => toast.error(errorMessage(e)));

  return (
    <div className="space-y-4">
      <div className="space-y-2 rounded-lg border p-3">
        <Textarea value={body} onChange={(e) => setBody(e.target.value)} placeholder="Write a note… (Ctrl/⌘+Enter to save)" rows={3} onKeyDown={(e) => (e.metaKey || e.ctrlKey) && e.key === "Enter" && body.trim() && submit()} aria-label="New note" />
        <div className="flex items-center justify-between gap-2">
          <Label className="flex items-center gap-2 text-sm font-normal">
            <Checkbox checked={pinned} onCheckedChange={(v) => setPinned(Boolean(v))} /> Pin to top
          </Label>
          <Button size="sm" onClick={submit} disabled={!body.trim() || create.isPending}>
            {create.isPending ? <Loader2 className="size-4 animate-spin" /> : null} Add note
          </Button>
        </div>
      </div>
      {q.isError ? <ProblemError error={q.error} /> : null}
      {q.isPending ? (
        <div className="space-y-2">
          <Skeleton className="h-20 w-full" />
          <Skeleton className="h-20 w-full" />
        </div>
      ) : q.data?.length ? (
        <ul className="space-y-2">
          {q.data.map((n) => (
            <NoteItem key={n.id} note={n} contactId={contactId} />
          ))}
        </ul>
      ) : q.isError ? null : (
        <EmptyState icon={StickyNote} title="No notes yet" description="Notes are private to the team and appear in the activity timeline." />
      )}
    </div>
  );
}

function NoteItem({ note, contactId }: { note: NoteDto; contactId: string }) {
  const patch = usePatchNote(contactId);
  const del = useDeleteNote(contactId);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(note.body);
  const run = (p: Promise<unknown>, ok?: string) => p.then(() => ok && toast.success(ok)).catch((e: unknown) => toast.error(errorMessage(e)));

  return (
    <li className="rounded-lg border p-3">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          {editing ? (
            <div className="space-y-2">
              <Textarea value={draft} onChange={(e) => setDraft(e.target.value)} rows={3} aria-label="Edit note" />
              <div className="flex gap-2">
                <Button size="sm" disabled={!draft.trim() || patch.isPending} onClick={() => run(patch.mutateAsync({ noteId: note.id, body: { body: draft.trim() } }).then(() => setEditing(false)), "Note updated")}>
                  Save
                </Button>
                <Button size="sm" variant="ghost" onClick={() => (setDraft(note.body), setEditing(false))}>
                  Cancel
                </Button>
              </div>
            </div>
          ) : (
            <button type="button" className="w-full text-left text-sm whitespace-pre-wrap" onClick={() => setEditing(true)} aria-label="Edit note">
              {note.body}
            </button>
          )}
          <p className="mt-1.5 text-xs text-muted-foreground" title={formatDateTime(note.createdAt)}>
            {formatRelative(note.createdAt)}
            {note.updatedAt !== note.createdAt ? " · edited" : ""}
          </p>
        </div>
        <Button size="icon-sm" variant="ghost" aria-label={note.pinned ? "Unpin" : "Pin"} onClick={() => run(patch.mutateAsync({ noteId: note.id, body: { pinned: !note.pinned } }))}>
          {note.pinned ? <PinOff className="size-4" /> : <Pin className="size-4" />}
        </Button>
        <ConfirmDialog
          title="Delete this note?"
          confirmLabel="Delete"
          destructive
          trigger={
            <Button size="icon-sm" variant="ghost" aria-label="Delete note">
              <Trash2 className="size-4" />
            </Button>
          }
          onConfirm={() => run(del.mutateAsync(note.id), "Note deleted")}
        />
      </div>
      {note.pinned ? <span className="mt-1 inline-flex items-center gap-1 text-[11px] text-muted-foreground"><Pin className="size-3" /> Pinned</span> : null}
    </li>
  );
}
