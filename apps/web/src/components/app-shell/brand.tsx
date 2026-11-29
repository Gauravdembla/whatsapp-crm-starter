import { Feather } from "lucide-react";
import { APP_NAME } from "@/config/app";
import { cn } from "@/lib/utils";

export function BrandMark({ className }: { className?: string }) {
  return (
    <span className={cn("flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground", className)} aria-hidden>
      <Feather className="size-4" />
    </span>
  );
}

export function Brand({ compact }: { compact?: boolean }) {
  return (
    <span className="flex items-center gap-2">
      <BrandMark />
      {!compact ? (
        <span className="grid leading-tight">
          <span className="text-sm font-semibold">{APP_NAME}</span>
          <span className="text-[11px] text-muted-foreground">Admin dashboard</span>
        </span>
      ) : null}
    </span>
  );
}
