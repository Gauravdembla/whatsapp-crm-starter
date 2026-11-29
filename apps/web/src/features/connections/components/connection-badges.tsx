import { Badge } from "@/components/ui/badge";
import { providerLabel } from "@/features/connections/constants";
import { cn } from "@/lib/utils";

const QUALITY: Record<string, string> = {
  GREEN: "border-transparent bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300",
  YELLOW: "border-transparent bg-amber-100 text-amber-900 dark:bg-amber-500/15 dark:text-amber-300",
  RED: "border-transparent bg-red-100 text-red-800 dark:bg-red-500/15 dark:text-red-300",
};

export function QualityBadge({ quality }: { quality: string | null | undefined }) {
  if (!quality) return <span className="text-muted-foreground">—</span>;
  const key = quality.toUpperCase();
  return <Badge variant="outline" className={cn("capitalize", QUALITY[key] ?? "border-transparent bg-secondary")}>{key.toLowerCase()}</Badge>;
}

/** `TIER_10K` → `10K / day`. */
export function tierLabel(tier: string | null | undefined) {
  if (!tier) return "—";
  const m = /TIER_(\w+)/i.exec(tier);
  if (!m) return tier;
  const v = m[1]?.toUpperCase();
  return v === "UNLIMITED" ? "Unlimited" : `${v} / day`;
}

export function ProviderBadge({ provider }: { provider: string }) {
  return <Badge variant="secondary">{providerLabel(provider)}</Badge>;
}
