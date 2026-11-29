import { Ban } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import type { ContactLifecycle } from "@/lib/api/dto";
import { cn } from "@/lib/utils";

export const LIFECYCLE_LABEL: Record<ContactLifecycle, string> = { lead: "Lead", customer: "Customer", webinar_lead: "Webinar lead" };

const TONE: Record<ContactLifecycle, string> = {
  lead: "border-transparent bg-sky-100 text-sky-800 dark:bg-sky-500/15 dark:text-sky-300",
  customer: "border-transparent bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300",
  webinar_lead: "border-transparent bg-violet-100 text-violet-800 dark:bg-violet-500/15 dark:text-violet-300",
};

export function LifecycleBadge({ lifecycle, className }: { lifecycle: ContactLifecycle; className?: string }) {
  return (
    <Badge variant="outline" className={cn("font-medium", TONE[lifecycle], className)}>
      {LIFECYCLE_LABEL[lifecycle]}
    </Badge>
  );
}

export function SuppressedBadge({ className }: { className?: string }) {
  return (
    <Badge variant="destructive" className={cn("gap-1 font-medium", className)}>
      <Ban className="size-3" aria-hidden /> Suppressed
    </Badge>
  );
}

export function TagChip({ name, color, onRemove }: { name: string; color?: string | null; onRemove?: () => void }) {
  return (
    <Badge variant="secondary" className="gap-1 font-normal">
      {color ? <span className="inline-block size-2 rounded-full" style={{ background: color }} aria-hidden /> : null}
      {name}
      {onRemove ? (
        <button type="button" aria-label={`Remove tag ${name}`} className="ml-0.5 rounded-sm text-muted-foreground hover:text-foreground" onClick={onRemove}>
          ×
        </button>
      ) : null}
    </Badge>
  );
}
