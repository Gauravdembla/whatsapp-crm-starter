"use client";

import { useMemo, useState } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { UserPlus, UsersRound } from "lucide-react";
import type { UserDto } from "@/lib/api/dto";
import { formatDateTime, formatRelative } from "@/lib/format/date";
import { formatPhone } from "@/lib/format/phone";
import { useUsers } from "@/features/users/hooks";
import { displayName, initials, useMe } from "@/features/auth/hooks";
import { useHasRole } from "@/components/auth/require-role";
import { PageHeader } from "@/components/page-header";
import { DataTable } from "@/components/data-table";
import { StatusBadge } from "@/components/status-badge";
import { EmptyState } from "@/components/empty-state";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { SwitchField } from "@/components/switch-field";
import { InviteUserDialog } from "./invite-user-dialog";
import { UserActions } from "./user-actions";

export function TeamPage() {
  const q = useUsers();
  const { data: me } = useMe();
  const isAdmin = useHasRole(["admin"]);
  const [showInactive, setShowInactive] = useState(false);
  const [inviteOpen, setInviteOpen] = useState(false);

  const rows = useMemo(() => (q.data ?? []).filter((u) => showInactive || u.isActive), [q.data, showInactive]);

  const columns = useMemo<ColumnDef<UserDto, unknown>[]>(
    () => [
      {
        id: "name",
        header: "Name",
        enableHiding: false,
        cell: ({ row }) => (
          <div className="flex items-center gap-3">
            <Avatar className="size-8">
              <AvatarFallback className="text-xs">{initials(row.original)}</AvatarFallback>
            </Avatar>
            <div className="min-w-0">
              <p className="truncate font-medium">
                {displayName(row.original)}
                {row.original.id === me?.id ? <span className="ml-1.5 text-xs text-muted-foreground">(you)</span> : null}
              </p>
              <p className="truncate text-xs text-muted-foreground">{row.original.email}</p>
            </div>
          </div>
        ),
      },
      { id: "role", header: "Role", accessorKey: "role", cell: ({ row }) => <Badge variant="secondary" className="capitalize">{row.original.role}</Badge> },
      { id: "status", header: "Status", cell: ({ row }) => <StatusBadge status={row.original.isActive ? "active" : "inactive"} /> },
      { id: "phone", header: "Phone", accessorKey: "phoneE164", cell: ({ row }) => formatPhone(row.original.phoneE164) },
      { id: "lastLoginAt", header: "Last login", accessorKey: "lastLoginAt", cell: ({ row }) => <span title={formatDateTime(row.original.lastLoginAt)}>{formatRelative(row.original.lastLoginAt, "Never")}</span> },
      { id: "createdAt", header: "Joined", accessorKey: "createdAt", cell: ({ row }) => formatDateTime(row.original.createdAt) },
      ...(isAdmin ? [{ id: "actions", header: "", enableHiding: false, size: 48, cell: ({ row }) => <UserActions user={row.original} isSelf={row.original.id === me?.id} /> } satisfies ColumnDef<UserDto, unknown>] : []),
    ],
    [isAdmin, me?.id],
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Team"
        description="People who can sign in to the dashboard. Roles: admin (everything), manager (contacts, campaigns, team view), agent (day-to-day)."
        actions={
          isAdmin ? (
            <Button size="sm" onClick={() => setInviteOpen(true)}>
              <UserPlus className="size-4" /> Invite user
            </Button>
          ) : null
        }
      />
      <DataTable
        error={q.error}
        onRetry={() => void q.refetch()}
        columns={columns}
        data={rows}
        isLoading={q.isPending}
        getRowId={(u) => u.id}
        initialColumnVisibility={{ createdAt: false }}
        toolbar={
          <SwitchField id="show-inactive" label="Show deactivated" checked={showInactive} onCheckedChange={setShowInactive} />
        }
        emptyState={<EmptyState icon={UsersRound} title="No team members" description="Invite the first person to get started." className="border-0" />}
      />
      <InviteUserDialog open={inviteOpen} onOpenChange={setInviteOpen} />
    </div>
  );
}
