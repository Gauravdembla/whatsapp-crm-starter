"use client";

import { useState } from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { ProblemError } from "@/components/problem-error";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useCreateSuppression } from "../hooks";

export function AddSuppressionDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const create = useCreateSuppression();
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [reason, setReason] = useState("");
  const close = (o: boolean) => {
    if (!o) {
      setPhone("");
      setEmail("");
      setReason("");
      create.reset();
    }
    onOpenChange(o);
  };
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await create.mutateAsync({ phone: phone.trim() || undefined, email: email.trim() || undefined, reason: reason.trim() || undefined, source: "dashboard" });
      toast.success("Suppressed");
      close(false);
    } catch {
      /* ProblemError */
    }
  };
  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={submit} className="space-y-4" noValidate>
          <DialogHeader>
            <DialogTitle>Suppress a phone or email</DialogTitle>
            <DialogDescription>Either one is enough. A matching contact is flagged immediately.</DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="sup-phone">Phone</Label>
            <Input id="sup-phone" type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="98765 43210" autoFocus />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="sup-email">Email</Label>
            <Input id="sup-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="sup-reason">Reason (optional)</Label>
            <Textarea id="sup-reason" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Asked to stop via WhatsApp" />
          </div>
          {create.isError ? <ProblemError error={create.error} compact /> : null}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => close(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={(!phone.trim() && !email.trim()) || create.isPending}>
              {create.isPending ? <Loader2 className="size-4 animate-spin" /> : null} Suppress
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
