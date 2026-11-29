"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { CONTACT_LIFECYCLES } from "@aoe/shared";
import { Ban, ChevronDown, Pencil, Repeat, RotateCcw, Trash2, Undo2 } from "lucide-react";
import { toast } from "sonner";
import type { ContactDetailDto, ContactLifecycle } from "@/lib/api/dto";
import { errorMessage } from "@/lib/api/problem";
import { queryKeys } from "@/lib/query-keys";
import { useHasRole } from "@/components/auth/require-role";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { suppressionsApi } from "@/features/suppressions/api";
import { useDeleteContact, usePatchContact, useRestoreContact } from "../../hooks";
import { LIFECYCLE_LABEL } from "../lifecycle-badge";
import { EditContactSheet } from "./edit-contact-sheet";

/** Suppress adds phone + email to the list; unsuppress removes every matching suppression row. */
function useToggleSuppression(contact: ContactDetailDto) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (suppress: boolean) => {
      if (suppress) {
        if (contact.phone) await suppressionsApi.create({ phone: contact.phone, reason: "Suppressed from contact page", source: "dashboard" });
        if (contact.email && !contact.phone) await suppressionsApi.create({ email: contact.email, reason: "Suppressed from contact page", source: "dashboard" });
        return;
      }
      const check = await suppressionsApi.check({ phone: contact.phone ?? undefined, email: contact.email ?? undefined });
      await Promise.all(check.matches.map((m) => suppressionsApi.remove(m.id)));
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.contacts.detail(contact.id) });
      void qc.invalidateQueries({ queryKey: queryKeys.contacts.activities(contact.id) });
      void qc.invalidateQueries({ queryKey: queryKeys.suppressions.all });
    },
  });
}

export function ContactActions({ contact }: { contact: ContactDetailDto }) {
  const router = useRouter();
  const canDelete = useHasRole(["admin", "manager"]);
  const [editOpen, setEditOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const patch = usePatchContact(contact.id);
  const del = useDeleteContact();
  const restore = useRestoreContact();
  const suppression = useToggleSuppression(contact);
  const run = (p: Promise<unknown>, ok: string) => p.then(() => toast.success(ok)).catch((e: unknown) => toast.error(errorMessage(e)));

  return (
    <div className="flex shrink-0 items-center gap-2">
      <Button variant="outline" onClick={() => setEditOpen(true)} disabled={Boolean(contact.deletedAt)}>
        <Pencil className="size-4" /> Edit
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" aria-label="More actions">
            Actions <ChevronDown className="size-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-52">
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>
              <Repeat className="size-4" /> Change lifecycle
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent>
              {CONTACT_LIFECYCLES.map((l) => (
                <DropdownMenuItem key={l} disabled={l === contact.lifecycle} onSelect={() => run(patch.mutateAsync({ lifecycle: l as ContactLifecycle }), `Moved to ${LIFECYCLE_LABEL[l]}`)}>
                  {LIFECYCLE_LABEL[l]}
                </DropdownMenuItem>
              ))}
            </DropdownMenuSubContent>
          </DropdownMenuSub>
          {contact.suppressed ? (
            <DropdownMenuItem onSelect={() => run(suppression.mutateAsync(false), "Suppression removed")}>
              <Undo2 className="size-4" /> Remove suppression
            </DropdownMenuItem>
          ) : (
            <DropdownMenuItem onSelect={() => run(suppression.mutateAsync(true), "Contact suppressed")} disabled={!contact.phone && !contact.email}>
              <Ban className="size-4" /> Suppress
            </DropdownMenuItem>
          )}
          {canDelete ? (
            <>
              <DropdownMenuSeparator />
              {contact.deletedAt ? (
                <DropdownMenuItem onSelect={() => run(restore.mutateAsync(contact.id), "Contact restored")}>
                  <RotateCcw className="size-4" /> Restore
                </DropdownMenuItem>
              ) : (
                <DropdownMenuItem variant="destructive" onSelect={() => setDeleteOpen(true)}>
                  <Trash2 className="size-4" /> Delete
                </DropdownMenuItem>
              )}
            </>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>

      <EditContactSheet contact={contact} open={editOpen} onOpenChange={setEditOpen} />
      <ConfirmDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        title="Delete this contact?"
        description="The contact is hidden from lists and campaigns, and can be restored by an admin from this page's link."
        confirmLabel="Delete"
        destructive
        onConfirm={() =>
          del
            .mutateAsync(contact.id)
            .then(() => {
              toast.success("Contact deleted", {
                action: {
                  label: "Undo",
                  onClick: () =>
                    void restore
                      .mutateAsync(contact.id)
                      .then(() => router.push(`/contacts/${contact.id}`))
                      .catch((err: unknown) => toast.error(`Couldn't restore the contact: ${errorMessage(err)}`)),
                },
              });
              router.push("/contacts");
            })
            .catch((e: unknown) => toast.error(errorMessage(e)))
        }
      />
    </div>
  );
}
