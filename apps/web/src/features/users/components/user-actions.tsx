"use client";

import { useState } from "react";
import { KeyRound, MoreHorizontal, ShieldCheck, Trash2, UserCheck, UserX } from "lucide-react";
import { toast } from "sonner";
import { USER_ROLES } from "@aoe/shared";
import type { UserDto } from "@/lib/api/dto";
import { errorMessage } from "@/lib/api/problem";
import { useDeactivateUser, useDeleteUser, usePatchUser, useResetUserPassword } from "@/features/users/hooks";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

export function UserActions({ user, isSelf }: { user: UserDto; isSelf: boolean }) {
  const patch = usePatchUser();
  const deactivate = useDeactivateUser();
  const reset = useResetUserPassword();
  const remove = useDeleteUser();
  const [confirmDeactivate, setConfirmDeactivate] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const run = (p: Promise<unknown>, ok: string) => p.then(() => toast.success(ok)).catch((e: unknown) => toast.error(errorMessage(e)));

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${user.email}`} onClick={(e) => e.stopPropagation()}>
            <MoreHorizontal className="size-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-48" onClick={(e) => e.stopPropagation()}>
          <DropdownMenuLabel className="truncate text-xs font-normal text-muted-foreground">{user.email}</DropdownMenuLabel>
          <DropdownMenuSeparator />
          <DropdownMenuSub>
            <DropdownMenuSubTrigger
              disabled={isSelf || !user.isActive}
              title={isSelf ? "You cannot change your own role. Ask another admin." : !user.isActive ? "Reactivate this person before changing their role." : undefined}
            >
              <ShieldCheck className="size-4" /> Change role
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent>
              <DropdownMenuRadioGroup value={user.role} onValueChange={(role) => run(patch.mutateAsync({ id: user.id, body: { role: role as UserDto["role"] } }), `Role set to ${role}`)}>
                {USER_ROLES.map((r) => (
                  <DropdownMenuRadioItem key={r} value={r} className="capitalize">
                    {r}
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuSubContent>
          </DropdownMenuSub>
          <DropdownMenuItem onClick={() => run(reset.mutateAsync(user.id), `Password reset sent to ${user.email}`)}>
            <KeyRound className="size-4" /> Send password reset
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          {user.isActive ? (
            <DropdownMenuItem variant="destructive" disabled={isSelf} onClick={() => setConfirmDeactivate(true)}>
              <UserX className="size-4" /> Deactivate
            </DropdownMenuItem>
          ) : (
            <DropdownMenuItem onClick={() => run(patch.mutateAsync({ id: user.id, body: { isActive: true } }), `${user.email} reactivated`)}>
              <UserCheck className="size-4" /> Reactivate
            </DropdownMenuItem>
          )}
          <DropdownMenuItem variant="destructive" disabled={isSelf} onClick={() => setConfirmDelete(true)}>
            <Trash2 className="size-4" /> Delete permanently
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <ConfirmDialog
        open={confirmDeactivate}
        onOpenChange={setConfirmDeactivate}
        title={`Deactivate ${user.email}?`}
        description="They will be signed out everywhere and can no longer log in. You can reactivate them later; nothing is deleted."
        confirmLabel="Deactivate"
        destructive
        onConfirm={() => run(deactivate.mutateAsync(user.id), `${user.email} deactivated`)}
      />
      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={`Delete ${user.email}?`}
        description="The account is removed for good and cannot be restored. Contacts, campaigns and notes they created stay, but will no longer show their name. Deactivate instead if you only want to block sign-in."
        confirmLabel="Delete permanently"
        destructive
        onConfirm={() => run(remove.mutateAsync(user.id), `${user.email} deleted`)}
      />
    </>
  );
}
