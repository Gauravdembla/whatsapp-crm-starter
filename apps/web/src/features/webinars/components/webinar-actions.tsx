"use client";

import { useState } from "react";
import { ArrowUpCircle, Loader2, MoreHorizontal, Pencil, Send, Trash2 } from "lucide-react";
import { toast } from "sonner";
import type { WebinarDto } from "@/lib/api/dto";
import { errorMessage } from "@/lib/api/problem";
import { usePromoteWebinar, useRetireWebinar, useTriggerWebinarWebhook } from "@/features/webinars/hooks";
import { useHasRole } from "@/components/auth/require-role";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";

interface WebinarActionsProps {
  webinar: WebinarDto;
  onEdit: (w: WebinarDto) => void;
  /** `buttons` renders inline (cards); `menu` renders a kebab (table rows). */
  variant?: "buttons" | "menu";
}

export function useWebinarActionState(webinar: WebinarDto) {
  const promote = usePromoteWebinar();
  const trigger = useTriggerWebinarWebhook();
  const retire = useRetireWebinar();
  const canWrite = useHasRole(["admin", "manager"]);
  const canPromote = webinar.role === "future" || (webinar.role === "current" && webinar.successorId !== null);
  const promoteLabel = webinar.role === "future" ? "Promote to current" : "Promote successor now";
  const run = (p: Promise<unknown>, ok: string) => p.then(() => toast.success(ok)).catch((e: unknown) => toast.error(errorMessage(e)));
  return {
    canWrite,
    canPromote,
    promoteLabel,
    isPast: webinar.role === "past",
    promoting: promote.isPending,
    triggering: trigger.isPending,
    doPromote: () => run(promote.mutateAsync(webinar.id), webinar.role === "future" ? `${webinar.programCode} is now current` : `Promoted successor for ${webinar.programCode}`),
    doTrigger: () => run(trigger.mutateAsync(webinar.id), "Sending the current webinar to connected tools (n8n, Flowmattic)"),
    doRetire: () => run(retire.mutateAsync(webinar.id), `${webinar.programCode} moved to past`),
  };
}

export function WebinarActions({ webinar, onEdit, variant = "menu" }: WebinarActionsProps) {
  const s = useWebinarActionState(webinar);
  const [confirmPromote, setConfirmPromote] = useState(false);
  const [confirmRetire, setConfirmRetire] = useState(false);
  if (!s.canWrite || s.isPast) return null;

  const dialogs = (
    <>
      <ConfirmDialog
        open={confirmPromote}
        onOpenChange={setConfirmPromote}
        title={s.promoteLabel + "?"}
        description={
          webinar.role === "future"
            ? `Any current webinar for ${webinar.programCode} moves to past, and connected tools (n8n, Flowmattic) are told about the change.`
            : `The current webinar moves to past and its successor becomes current for ${webinar.programCode}.`
        }
        confirmLabel="Promote"
        onConfirm={s.doPromote}
      />
      <ConfirmDialog
        open={confirmRetire}
        onOpenChange={setConfirmRetire}
        title={`Retire ${webinar.programName ?? webinar.programCode}?`}
        description="It moves to Past and its scheduled transition is cancelled. Nothing is deleted; past webinars are read-only."
        confirmLabel="Retire"
        destructive
        onConfirm={s.doRetire}
      />
    </>
  );

  if (variant === "buttons") {
    return (
      <div className="flex flex-wrap items-center gap-2">
        {s.canPromote ? (
          <Button size="sm" onClick={() => setConfirmPromote(true)} disabled={s.promoting}>
            {s.promoting ? <Loader2 className="size-4 animate-spin" /> : <ArrowUpCircle className="size-4" />} {webinar.role === "future" ? "Promote now" : "Promote successor"}
          </Button>
        ) : null}
        {webinar.role === "current" ? (
          <Button size="sm" variant="outline" onClick={s.doTrigger} disabled={s.triggering}>
            {s.triggering ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />} Re-send to integrations
          </Button>
        ) : null}
        <Button size="sm" variant="outline" onClick={() => onEdit(webinar)}>
          <Pencil className="size-4" /> Edit
        </Button>
        <Button size="sm" variant="ghost" className="text-destructive" onClick={() => setConfirmRetire(true)}>
          <Trash2 className="size-4" /> Retire
        </Button>
        {dialogs}
      </div>
    );
  }

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${webinar.programCode}`} onClick={(e) => e.stopPropagation()}>
            <MoreHorizontal className="size-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-52" onClick={(e) => e.stopPropagation()}>
          <DropdownMenuItem onClick={() => onEdit(webinar)}>
            <Pencil className="size-4" /> Edit
          </DropdownMenuItem>
          {s.canPromote ? (
            <DropdownMenuItem onClick={() => setConfirmPromote(true)}>
              <ArrowUpCircle className="size-4" /> {s.promoteLabel}
            </DropdownMenuItem>
          ) : null}
          {webinar.role === "current" ? (
            <DropdownMenuItem onClick={s.doTrigger}>
              <Send className="size-4" /> Re-send to integrations
            </DropdownMenuItem>
          ) : null}
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onClick={() => setConfirmRetire(true)}>
            <Trash2 className="size-4" /> Retire
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {dialogs}
    </>
  );
}
