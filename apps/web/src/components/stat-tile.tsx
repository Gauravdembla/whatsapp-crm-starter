import Link from "next/link";
import type { LucideIcon } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

interface StatTileProps {
  label: string;
  value: React.ReactNode;
  hint?: React.ReactNode;
  icon?: LucideIcon;
  href?: string;
  loading?: boolean;
  className?: string;
}

const nf = new Intl.NumberFormat("en-IN");
export const formatCount = (n: number | null | undefined, approx = false) =>
  n === null || n === undefined ? "—" : `${approx ? "≈" : ""}${nf.format(n)}`;

export function StatTile({ label, value, hint, icon: Icon, href, loading, className }: StatTileProps) {
  const body = (
    <Card className={cn("h-full gap-0 py-0", href && "transition-colors hover:bg-accent/40", className)}>
      <CardContent className="flex items-start justify-between gap-3 p-5">
        <div className="min-w-0">
          <p className="text-sm text-muted-foreground">{label}</p>
          {loading ? <Skeleton className="mt-2 h-8 w-24" /> : <p className="mt-1 truncate text-3xl font-semibold tabular-nums tracking-tight">{value}</p>}
          {hint ? <p className="mt-1 text-xs text-muted-foreground">{hint}</p> : null}
        </div>
        {Icon ? (
          <div className="flex size-9 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground">
            <Icon className="size-4" aria-hidden />
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
  return href ? (
    <Link href={href} className="block rounded-xl focus-visible:outline-2 focus-visible:outline-ring">
      {body}
    </Link>
  ) : (
    body
  );
}
