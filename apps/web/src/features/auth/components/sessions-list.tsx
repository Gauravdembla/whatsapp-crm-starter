"use client";

import { Laptop, LogOut, Smartphone } from "lucide-react";
import { toast } from "sonner";
import type { SessionDto } from "@/lib/api/dto";
import { errorMessage } from "@/lib/api/problem";
import { formatDateTime, formatRelative } from "@/lib/format/date";
import { useRevokeSession, useSessions } from "@/features/auth/hooks";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { ProblemError } from "@/components/problem-error";
import { EmptyState } from "@/components/empty-state";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";

function describeAgent(ua: string | null) {
  if (!ua) return { label: "Unknown device", mobile: false };
  const mobile = /Mobile|Android|iPhone|iPad/i.test(ua);
  const browser = /Edg\//.test(ua) ? "Edge" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : /Firefox\//.test(ua) ? "Firefox" : "Browser";
  const os = /Windows/.test(ua) ? "Windows" : /Mac OS/.test(ua) ? "macOS" : /Android/.test(ua) ? "Android" : /iPhone|iPad/.test(ua) ? "iOS" : /Linux/.test(ua) ? "Linux" : "";
  return { label: [browser, os].filter(Boolean).join(" · "), mobile };
}

export function SessionsList() {
  const q = useSessions();
  const revoke = useRevokeSession();

  if (q.isPending) {
    return (
      <div className="space-y-2">
        {Array.from({ length: 2 }).map((_, i) => (
          <Skeleton key={i} className="h-14 w-full" />
        ))}
      </div>
    );
  }
  if (q.isError) return <ProblemError error={q.error} />;
  if (!q.data.length) return <EmptyState title="No active sessions" className="py-8" />;

  return (
    <ul className="divide-y">
      {q.data.map((s: SessionDto) => {
        const d = describeAgent(s.userAgent);
        const Icon = d.mobile ? Smartphone : Laptop;
        return (
          <li key={s.id} className="flex items-center gap-3 py-3">
            <div className="flex size-9 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground">
              <Icon className="size-4" aria-hidden />
            </div>
            <div className="min-w-0 flex-1">
              <p className="flex items-center gap-2 text-sm font-medium">
                <span className="truncate">{d.label}</span>
                {s.current ? <Badge variant="secondary">This device</Badge> : null}
              </p>
              <p className="truncate text-xs text-muted-foreground">
                {s.ip ?? "IP unknown"} · signed in {formatDateTime(s.createdAt)} · last active {formatRelative(s.lastUsedAt ?? s.createdAt)}
              </p>
            </div>
            {!s.current ? (
              <ConfirmDialog
                title="Sign out this device?"
                description={`${d.label} will need to sign in again.`}
                confirmLabel="Sign out"
                destructive
                trigger={
                  <Button variant="outline" size="sm" disabled={revoke.isPending}>
                    <LogOut className="size-4" /> Revoke
                  </Button>
                }
                onConfirm={() => revoke.mutateAsync(s.id).then(() => toast.success("Session revoked")).catch((e: unknown) => toast.error(errorMessage(e)))}
              />
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}
