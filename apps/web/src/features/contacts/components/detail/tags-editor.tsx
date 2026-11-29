"use client";

import { useState } from "react";
import { Loader2, Pencil } from "lucide-react";
import { toast } from "sonner";
import type { ContactDetailDto } from "@/lib/api/dto";
import { errorMessage } from "@/lib/api/problem";
import { Button } from "@/components/ui/button";
import { useSetContactTags } from "../../hooks";
import { TagChip } from "../lifecycle-badge";
import { TagPicker } from "../tag-picker";

export function TagsEditor({ contact }: { contact: ContactDetailDto }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<string[]>([]);
  const set = useSetContactTags(contact.id);

  const start = () => {
    setDraft(contact.tags.map((t) => t.name));
    setEditing(true);
  };
  const save = () =>
    set
      .mutateAsync(draft)
      .then(() => {
        toast.success("Tags updated");
        setEditing(false);
      })
      .catch((e: unknown) => toast.error(errorMessage(e)));

  if (editing) {
    return (
      <div className="space-y-2">
        <TagPicker value={draft} onChange={setDraft} />
        <div className="flex gap-2">
          <Button size="sm" onClick={save} disabled={set.isPending}>
            {set.isPending ? <Loader2 className="size-4 animate-spin" /> : null} Save
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setEditing(false)}>
            Cancel
          </Button>
        </div>
      </div>
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {contact.tags.length ? contact.tags.map((t) => <TagChip key={t.id} name={t.name} color={t.color} />) : <span className="text-sm text-muted-foreground">No tags</span>}
      <Button size="xs" variant="ghost" onClick={start} aria-label="Edit tags">
        <Pencil className="size-3" /> Edit
      </Button>
    </div>
  );
}
