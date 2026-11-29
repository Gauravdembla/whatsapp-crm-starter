"use client";

import { Cable } from "lucide-react";
import { useConnections } from "@/features/connections/hooks";
import { QualityBadge, ProviderBadge, tierLabel } from "@/features/connections/components/connection-badges";
import { ProblemError } from "@/components/problem-error";
import { EmptyState } from "@/components/empty-state";
import { StatusBadge } from "@/components/status-badge";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import type { WizardState } from "../wizard-state";

interface Props {
  state: WizardState;
  update: (patch: Partial<WizardState>) => void;
}

export function ConnectionStep({ state, update }: Props) {
  const q = useConnections();
  if (q.isPending) return <div className="grid gap-3 sm:grid-cols-2">{Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-24" />)}</div>;
  if (q.isError) return <ProblemError error={q.error} />;
  const list = q.data ?? [];
  const usable = list.filter((c) => c.status !== "error");
  if (!list.length) return <EmptyState icon={Cable} title="No connections" description="Add a sender number under Connections first." />;

  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">Pick the sender number. Paused connections can be chosen but the campaign will wait until they resume; connections in error are hidden.</p>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {usable.map((c) => {
          const selected = state.connectionId === c.id;
          return (
            <button
              key={c.id} type="button" aria-pressed={selected}
              onClick={() => update({ connectionId: c.id, ...(c.id !== state.connectionId ? { templateId: null } : {}) })}
              className={cn("rounded-lg border p-4 text-left transition-colors hover:bg-accent/40", selected && "border-primary bg-accent/40 ring-1 ring-primary")}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate font-medium">{c.name}</p>
                  <p className="truncate text-xs text-muted-foreground">{c.displayPhone ?? c.phoneNumberId}</p>
                </div>
                <StatusBadge status={c.status} kind="connection" />
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                <ProviderBadge provider={c.provider} />
                <QualityBadge quality={c.qualityRating} />
                <span>{tierLabel(c.messagingTier)}</span>
                <span>· {c.ratePerSec} msg/s</span>
              </div>
            </button>
          );
        })}
      </div>
      {usable.length < list.length ? <p className="text-xs text-muted-foreground">{list.length - usable.length} connection(s) in error state hidden.</p> : null}
    </div>
  );
}
