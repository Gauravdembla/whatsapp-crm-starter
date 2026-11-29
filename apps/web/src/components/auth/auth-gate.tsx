"use client";

import { useCallback, useEffect, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { RefreshCw, WifiOff } from "lucide-react";
import { queryKeys } from "@/lib/query-keys";
import { tokenStore } from "@/lib/auth/token-store";
import { onSignedOut, refreshSessionDetailed } from "@/lib/auth/refresh";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/empty-state";
import { Skeleton } from "@/components/ui/skeleton";

/**
 * Bootstraps the session on first client render: exchanges the httpOnly refresh
 * cookie for an access token (kept in memory) and primes the `me` query. While
 * booting it renders a neutral skeleton; if the API says the session is gone it
 * sends the user to `/login` with a `next` param. If the API is simply unreachable
 * it says so and offers a retry, rather than pretending the user is signed out.
 */
export function AuthGate({ children }: { children: React.ReactNode }) {
  const qc = useQueryClient();
  const router = useRouter();
  const pathname = usePathname();
  const [ready, setReady] = useState(() => tokenStore.get() !== null);
  const [offline, setOffline] = useState<{ status?: number } | null>(null);

  const boot = useCallback(() => {
    const toLogin = () => router.replace(pathname === "/" ? "/login" : `/login?next=${encodeURIComponent(pathname)}`);
    setOffline(null);
    return refreshSessionDetailed().then(({ user, offline: isOffline, status }) => {
      if (isOffline) {
        setOffline({ status });
        return;
      }
      if (!user) {
        toLogin();
        return;
      }
      qc.setQueryData(queryKeys.auth.me(), user);
      setReady(true);
    });
  }, [qc, router, pathname]);

  useEffect(() => {
    const unsubscribe = onSignedOut((reason) => {
      qc.clear();
      const params = new URLSearchParams(reason === "expired" ? { reason } : {});
      if (pathname !== "/") params.set("next", pathname);
      router.replace(params.size ? `/login?${params.toString()}` : "/login");
    });
    if (tokenStore.get()) {
      setReady(true);
      return unsubscribe;
    }
    void boot();
    return unsubscribe;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (offline) return <BootOffline status={offline.status} onRetry={() => void boot()} />;
  if (!ready) return <BootSkeleton />;
  return <>{children}</>;
}

function BootOffline({ status, onRetry }: { status?: number; onRetry: () => void }) {
  const serverFault = status !== undefined && status >= 500 && status < 502;
  return (
    <div className="flex min-h-svh items-center justify-center p-6">
      <EmptyState
        icon={WifiOff}
        title={serverFault ? "The server has a problem" : status ? "The server isn't responding" : "Can't reach the server"}
        description={
          serverFault
            ? `You're still signed in, but the CRM server returned an error (${status}) while opening the dashboard. Try again in a minute; if it keeps happening, tell the CRM team.`
            : status
              ? `You're still signed in, but the CRM server isn't answering (${status}) — it may be restarting after an update. Wait a minute, then try again.`
              : "You're still signed in — the dashboard just can't contact the CRM server. Check your internet connection, then try again."
        }
        action={
          <Button onClick={onRetry}>
            <RefreshCw className="size-4" aria-hidden /> Try again
          </Button>
        }
      />
    </div>
  );
}

function BootSkeleton() {
  return (
    <div className="flex min-h-svh" aria-busy="true" aria-label="Loading">
      <div className="hidden w-64 border-r p-4 md:block">
        <Skeleton className="mb-6 h-8 w-40" />
        {Array.from({ length: 8 }).map((_, i) => (
          <Skeleton key={i} className="mb-2 h-7 w-full" />
        ))}
      </div>
      <div className="flex-1 p-6">
        <Skeleton className="mb-6 h-8 w-64" />
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-28 w-full" />
          ))}
        </div>
      </div>
    </div>
  );
}
