"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { BarChart3, Ban, Copy, Eye, Loader2, MoreHorizontal, Pause, Pencil, Play, Send, Trash2, Zap } from "lucide-react";
import { toast } from "sonner";
import { errorMessage } from "@/lib/api/problem";
import { useCampaignAction, useDeleteCampaign, type CampaignAction } from "@/features/campaigns/hooks";
import { TERMINAL_CAMPAIGN_STATUSES, type CampaignDto } from "@/features/campaigns/types";
import { useHasRole } from "@/components/auth/require-role";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";

interface ActionSpec {
  action: CampaignAction;
  label: string;
  icon: typeof Play;
  statuses: CampaignDto["status"][];
  confirm?: { title: string; description: string; destructive?: boolean };
  success: string;
}

const ACTIONS: ActionSpec[] = [
  { action: "submit", label: "Submit", icon: Send, statuses: ["draft"], success: "Campaign submitted" },
  { action: "triggerNow", label: "Trigger now", icon: Zap, statuses: ["scheduled"], confirm: { title: "Start this campaign now?", description: "The schedule is ignored and sending begins immediately." }, success: "Campaign started" },
  { action: "pause", label: "Pause", icon: Pause, statuses: ["running", "queued"], success: "Campaign paused" },
  { action: "resume", label: "Resume", icon: Play, statuses: ["paused"], success: "Campaign resumed" },
  { action: "cancel", label: "Cancel", icon: Ban, statuses: ["scheduled", "queued", "running", "paused"], confirm: { title: "Cancel this campaign?", description: "Queued recipients are marked cancelled. Messages already sent are unaffected. This cannot be undone.", destructive: true }, success: "Campaign cancelled" },
];

export function useCampaignActionRunner() {
  const act = useCampaignAction();
  const router = useRouter();
  const run = (c: CampaignDto, spec: ActionSpec) =>
    act.mutateAsync({ id: c.id, action: spec.action }).then((r) => {
      toast.success(spec.success);
      return r;
    }).catch((e: unknown) => toast.error(errorMessage(e)));
  const duplicate = (c: CampaignDto) =>
    act.mutateAsync({ id: c.id, action: "duplicate" }).then((copy) => {
      toast.success(`Duplicated as "${copy.name}"`);
      router.push(`/campaigns/${copy.id}/edit`);
    }).catch((e: unknown) => toast.error(errorMessage(e)));
  return { run, duplicate, pending: act.isPending };
}

/** Kebab menu for table rows, or a button bar for the detail page; items depend on the campaign status. */
export function CampaignActions({ campaign: c, variant = "menu", afterDelete }: { campaign: CampaignDto; variant?: "menu" | "bar"; afterDelete?: () => void }) {
  const canWrite = useHasRole(["admin", "manager"]);
  const { run, duplicate, pending } = useCampaignActionRunner();
  const del = useDeleteCampaign();
  const [confirm, setConfirm] = useState<ActionSpec | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const available = ACTIONS.filter((a) => a.statuses.includes(c.status));
  const canDelete = TERMINAL_CAMPAIGN_STATUSES.includes(c.status);
  const canEdit = c.status === "draft" || c.status === "scheduled";
  const showReport = ["running", "paused", "completed", "cancelled"].includes(c.status);

  const trigger = (spec: ActionSpec) => (spec.confirm ? setConfirm(spec) : void run(c, spec));
  const doDelete = () => del.mutateAsync(c.id).then(() => { toast.success("Campaign deleted"); afterDelete?.(); }).catch((e: unknown) => toast.error(errorMessage(e)));

  const dialogs = (
    <>
      <ConfirmDialog
        open={confirm !== null}
        onOpenChange={(o) => !o && setConfirm(null)}
        title={confirm?.confirm?.title ?? ""}
        description={confirm?.confirm?.description}
        confirmLabel={confirm?.label}
        destructive={confirm?.confirm?.destructive}
        onConfirm={() => confirm && run(c, confirm)}
      />
      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={`Delete "${c.name}"?`}
        description="The campaign, its recipients and report are removed permanently."
        confirmLabel="Delete"
        destructive
        onConfirm={doDelete}
      />
    </>
  );

  if (variant === "bar") {
    return (
      <div className="flex flex-wrap items-center gap-2">
        {canWrite && available.map((a) => (
          <Button key={a.action} variant={a.action === "cancel" ? "ghost" : a.action === "submit" ? "default" : "outline"} size="sm" onClick={() => trigger(a)} disabled={pending} className={a.action === "cancel" ? "text-destructive" : undefined}>
            <a.icon className="size-4" /> {a.label}
          </Button>
        ))}
        {canWrite && canEdit ? <Button variant="outline" size="sm" asChild><Link href={`/campaigns/${c.id}/edit`}><Pencil className="size-4" /> Edit</Link></Button> : null}
        {showReport ? <Button variant="outline" size="sm" asChild><Link href={`/campaigns/${c.id}/report`}><BarChart3 className="size-4" /> Report</Link></Button> : null}
        {canWrite ? <Button variant="outline" size="sm" onClick={() => duplicate(c)} disabled={pending}><Copy className="size-4" /> Duplicate</Button> : null}
        {canWrite && canDelete ? <Button variant="ghost" size="sm" className="text-destructive" onClick={() => setConfirmDelete(true)}><Trash2 className="size-4" /> Delete</Button> : null}
        {dialogs}
      </div>
    );
  }

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${c.name}`} onClick={(e) => e.stopPropagation()}>
            {pending ? <Loader2 className="size-4 animate-spin" /> : <MoreHorizontal className="size-4" />}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-48" onClick={(e) => e.stopPropagation()}>
          <DropdownMenuItem asChild><Link href={`/campaigns/${c.id}`}><Eye className="size-4" /> Open</Link></DropdownMenuItem>
          {showReport ? <DropdownMenuItem asChild><Link href={`/campaigns/${c.id}/report`}><BarChart3 className="size-4" /> View report</Link></DropdownMenuItem> : null}
          {canWrite && canEdit ? <DropdownMenuItem asChild><Link href={`/campaigns/${c.id}/edit`}><Pencil className="size-4" /> Edit</Link></DropdownMenuItem> : null}
          {canWrite ? <DropdownMenuSeparator /> : null}
          {canWrite && available.map((a) => (
            <DropdownMenuItem key={a.action} onClick={() => trigger(a)} variant={a.action === "cancel" ? "destructive" : "default"}>
              <a.icon className="size-4" /> {a.label}
            </DropdownMenuItem>
          ))}
          {canWrite ? <DropdownMenuItem onClick={() => duplicate(c)}><Copy className="size-4" /> Duplicate</DropdownMenuItem> : null}
          {canWrite && canDelete ? (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onClick={() => setConfirmDelete(true)}><Trash2 className="size-4" /> Delete</DropdownMenuItem>
            </>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>
      {dialogs}
    </>
  );
}
