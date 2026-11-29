"use client";

import type { UserRole } from "@aoe/shared";
import { ShieldAlert } from "lucide-react";
import { useMe } from "@/features/auth/hooks";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState } from "@/components/empty-state";

interface RequireRoleProps {
  roles: readonly UserRole[];
  children: React.ReactNode;
  /** Rendered instead of the default "no access" panel. `null` hides silently. */
  fallback?: React.ReactNode;
}

/** Client-side gate. The API enforces roles regardless; this only shapes the UI. */
export function RequireRole({ roles, children, fallback }: RequireRoleProps) {
  const { data: me, isPending } = useMe();
  if (isPending && !me) return <Skeleton className="h-24 w-full" />;
  if (me && roles.includes(me.role)) return <>{children}</>;
  if (fallback !== undefined) return <>{fallback}</>;
  return (
    <EmptyState
      icon={ShieldAlert}
      title="You don't have access to this page"
      description={`This area is limited to ${roles.join(" and ")} accounts. Ask an admin if you need it.`}
    />
  );
}

export function useHasRole(roles: readonly UserRole[]) {
  const { data: me } = useMe();
  return me !== undefined && roles.includes(me.role);
}
