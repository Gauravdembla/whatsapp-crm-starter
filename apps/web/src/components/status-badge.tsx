import type { CampaignStatus, ConnectionStatus, DeliveryStatus, JobStatus, RecipientStatus } from "@aoe/shared";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

type Tone = "neutral" | "info" | "success" | "warning" | "danger" | "muted";

const TONE_CLASS: Record<Tone, string> = {
  neutral: "border-transparent bg-secondary text-secondary-foreground",
  info: "border-transparent bg-sky-100 text-sky-800 dark:bg-sky-500/15 dark:text-sky-300",
  success: "border-transparent bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300",
  warning: "border-transparent bg-amber-100 text-amber-900 dark:bg-amber-500/15 dark:text-amber-300",
  danger: "border-transparent bg-red-100 text-red-800 dark:bg-red-500/15 dark:text-red-300",
  muted: "border-transparent bg-muted text-muted-foreground",
};

const JOB: Record<JobStatus, Tone> = { queued: "neutral", running: "info", succeeded: "success", failed: "danger", cancelled: "muted" };
const CAMPAIGN: Record<CampaignStatus, Tone> = {
  draft: "neutral", scheduled: "info", queued: "info", running: "info", paused: "warning", completed: "success", cancelled: "muted",
};
const RECIPIENT: Record<RecipientStatus, Tone> = {
  queued: "neutral", sending: "info", sent: "info", delivered: "success", read: "success", failed: "danger", skipped: "muted", cancelled: "muted",
};
const CONNECTION: Record<ConnectionStatus, Tone> = { active: "success", paused: "warning", error: "danger" };
const DELIVERY: Record<DeliveryStatus, Tone> = { pending: "neutral", success: "success", failed: "danger", dead: "danger" };
const GENERIC: Record<string, Tone> = {
  active: "success", inactive: "muted", enabled: "success", disabled: "muted", true: "success", false: "muted",
  current: "success", future: "info", past: "muted", column: "info", jsonb: "neutral", archived: "muted", revoked: "danger", expired: "warning",
  queued: "neutral", running: "info", succeeded: "success", failed: "danger",
};

type Kind = "job" | "campaign" | "recipient" | "connection" | "delivery" | "generic";
const MAPS: Record<Kind, Record<string, Tone>> = { job: JOB, campaign: CAMPAIGN, recipient: RECIPIENT, connection: CONNECTION, delivery: DELIVERY, generic: GENERIC };

interface StatusBadgeProps {
  status: string;
  kind?: Kind;
  label?: string;
  pulse?: boolean;
  className?: string;
}

/** Colour-codes campaign / recipient / job / connection statuses consistently across pages. */
export function StatusBadge({ status, kind = "generic", label, pulse, className }: StatusBadgeProps) {
  const tone = MAPS[kind][status] ?? "neutral";
  const live = pulse ?? (((kind === "job" || kind === "campaign") && status === "running") || (kind === "recipient" && status === "sending"));
  return (
    <Badge variant="outline" className={cn("gap-1.5 font-medium capitalize", TONE_CLASS[tone], className)}>
      {live ? <span className="relative flex size-1.5"><span className="absolute inline-flex size-full animate-ping rounded-full bg-current opacity-60" /><span className="relative inline-flex size-1.5 rounded-full bg-current" /></span> : null}
      {label ?? status.replace(/_/g, " ")}
    </Badge>
  );
}
