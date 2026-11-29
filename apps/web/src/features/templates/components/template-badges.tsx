import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

const STATUS: Record<string, string> = {
  APPROVED: "border-transparent bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300",
  PENDING: "border-transparent bg-amber-100 text-amber-900 dark:bg-amber-500/15 dark:text-amber-300",
  IN_APPEAL: "border-transparent bg-amber-100 text-amber-900 dark:bg-amber-500/15 dark:text-amber-300",
  REJECTED: "border-transparent bg-red-100 text-red-800 dark:bg-red-500/15 dark:text-red-300",
  DISABLED: "border-transparent bg-red-100 text-red-800 dark:bg-red-500/15 dark:text-red-300",
  PAUSED: "border-transparent bg-muted text-muted-foreground",
};

export function TemplateStatusBadge({ status }: { status: string }) {
  const key = status.toUpperCase();
  return <Badge variant="outline" className={cn("capitalize", STATUS[key] ?? "border-transparent bg-secondary")}>{key.replace(/_/g, " ").toLowerCase()}</Badge>;
}

export function CategoryBadge({ category }: { category: string | null }) {
  if (!category) return null;
  return <Badge variant="secondary" className="capitalize">{category.toLowerCase()}</Badge>;
}

export function LanguageBadge({ language }: { language: string }) {
  return <Badge variant="outline" className="font-mono text-[11px]">{language}</Badge>;
}

export const TEMPLATE_STATUSES = ["APPROVED", "PENDING", "REJECTED", "PAUSED", "DISABLED"] as const;
