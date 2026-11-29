"use client";

import { useState } from "react";
import { Ban, MoreHorizontal, Pencil, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import type { ApiKeyDto, CreatedApiKeyResponse } from "@/lib/api/dto";
import { errorMessage } from "@/lib/api/problem";
import { useRevokeApiKey, useRotateApiKey } from "@/features/api-keys/hooks";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { ApiKeyReveal } from "./api-key-reveal";

export function ApiKeyActions({ apiKey: k, onEdit }: { apiKey: ApiKeyDto; onEdit: (k: ApiKeyDto) => void }) {
  const rotate = useRotateApiKey();
  const revoke = useRevokeApiKey();
  const [confirmRotate, setConfirmRotate] = useState(false);
  const [confirmRevoke, setConfirmRevoke] = useState(false);
  const [rotated, setRotated] = useState<CreatedApiKeyResponse | null>(null);
  const revoked = k.revokedAt !== null;

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${k.name}`} onClick={(e) => e.stopPropagation()}>
            <MoreHorizontal className="size-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-44" onClick={(e) => e.stopPropagation()}>
          <DropdownMenuItem disabled={revoked} onClick={() => onEdit(k)}>
            <Pencil className="size-4" /> Edit
          </DropdownMenuItem>
          <DropdownMenuItem disabled={revoked} onClick={() => setConfirmRotate(true)}>
            <RefreshCw className="size-4" /> Rotate key
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" disabled={revoked} onClick={() => setConfirmRevoke(true)}>
            <Ban className="size-4" /> Revoke
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <ConfirmDialog
        open={confirmRotate}
        onOpenChange={setConfirmRotate}
        title={`Rotate ${k.name}?`}
        description="The current key stops working immediately and a new one is generated. Update every integration that uses it."
        confirmLabel="Rotate"
        onConfirm={() =>
          rotate
            .mutateAsync(k.id)
            .then((r) => setRotated(r))
            .catch((e: unknown) => toast.error(errorMessage(e)))
        }
      />
      <ConfirmDialog
        open={confirmRevoke}
        onOpenChange={setConfirmRevoke}
        title={`Revoke ${k.name}?`}
        description="Revoking is permanent: requests with this key are rejected and it cannot be reactivated. Create a new key instead if you need access again."
        confirmLabel="Revoke key"
        destructive
        onConfirm={() =>
          revoke
            .mutateAsync(k.id)
            .then(() => toast.success(`${k.name} revoked`))
            .catch((e: unknown) => toast.error(errorMessage(e)))
        }
      />
      <Dialog open={rotated !== null} onOpenChange={(o) => !o && setRotated(null)}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Key rotated</DialogTitle>
            <DialogDescription>The new key is shown once. The old one no longer works.</DialogDescription>
          </DialogHeader>
          {rotated ? <ApiKeyReveal apiKey={rotated.key} name={rotated.name} /> : null}
          <DialogFooter>
            <Button onClick={() => setRotated(null)}>Done</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
