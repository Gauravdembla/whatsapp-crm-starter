"use client";

import { useEffect, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { IndianRupee, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { api, unwrap } from "@/lib/api/client";
import { ProblemError } from "@/components/problem-error";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export interface PayerPrefill { id: string | null; name: string | null; phone: string | null; email: string | null }

/** "2026-10-19T12:29" in India time, for a datetime-local box. */
const nowIst = () => new Date().toLocaleString("sv-SE", { timeZone: "Asia/Kolkata" }).slice(0, 16).replace(" ", "T");

/**
 * the owner (19 Oct 2026): a payment seen on GPay or Paytm is recorded through his JotForm form, so it reaches the
 * payments sheet's Sheet1 the usual way and the hourly sync attaches it to the contact. Nothing is written to the CRM here.
 */
export function RecordPaymentDialog({ open, onOpenChange, payer }: { open: boolean; onOpenChange: (open: boolean) => void; payer: PayerPrefill }) {
  const [f, setF] = useState({ name: "", phone: "", email: "", amount: "", paidAt: nowIst(), source: "", paymentId: "", product: "", notes: "" });
  useEffect(() => { if (open) setF({ name: payer.name ?? "", phone: payer.phone ?? "", email: payer.email ?? "", amount: "", paidAt: nowIst(), source: "", paymentId: "", product: "", notes: "" }); }, [open, payer]);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF((s) => ({ ...s, [k]: e.target.value }));
  const record = useMutation({
    mutationFn: () => unwrap(api.POST("/v1/jotform/payments", { body: {
      contactId: payer.id, name: f.name.trim(), phone: f.phone.trim(), email: f.email.trim() || null, amount: f.amount.trim(), paidAt: new Date(`${f.paidAt}:00+05:30`).toISOString(),
      source: f.source.trim(), paymentId: f.paymentId.trim(), product: f.product.trim() || null, notes: f.notes.trim() || null,
    } })),
    onSuccess: (r) => {
      toast.success(`Recorded in JotForm as submission ${r.submissionId}. It reaches the payments sheet and this contact at the next hourly sync.`);
      onOpenChange(false);
    },
  });
  const ready = f.name.trim() && f.phone.trim() && /^\d+(\.\d{1,2})?$/.test(f.amount.trim()) && f.paidAt && f.source.trim() && f.paymentId.trim();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Record a payment</DialogTitle>
          <DialogDescription>Goes to the JotForm payment form, then to the payments sheet as every payment does. Write the source and payment id exactly as they should appear in the sheet.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5 sm:col-span-2"><Label htmlFor="rp-name">Customer name</Label><Input id="rp-name" value={f.name} onChange={set("name")} /></div>
          <div className="space-y-1.5"><Label htmlFor="rp-phone">Mobile</Label><Input id="rp-phone" value={f.phone} onChange={set("phone")} placeholder="9480703736" /></div>
          <div className="space-y-1.5"><Label htmlFor="rp-email">Email</Label><Input id="rp-email" type="email" value={f.email} onChange={set("email")} /></div>
          <div className="space-y-1.5"><Label htmlFor="rp-amount">Amount (₹)</Label><Input id="rp-amount" inputMode="decimal" value={f.amount} onChange={set("amount")} placeholder="5999" /></div>
          <div className="space-y-1.5"><Label htmlFor="rp-when">Date and time (India)</Label><Input id="rp-when" type="datetime-local" value={f.paidAt} onChange={set("paidAt")} /></div>
          <div className="space-y-1.5"><Label htmlFor="rp-source">Payment source</Label><Input id="rp-source" value={f.source} onChange={set("source")} placeholder="Gpay" /></div>
          <div className="space-y-1.5"><Label htmlFor="rp-id">Payment id</Label><Input id="rp-id" value={f.paymentId} onChange={set("paymentId")} placeholder="UPI transaction id" /></div>
          <div className="space-y-1.5"><Label htmlFor="rp-product">Product</Label><Input id="rp-product" value={f.product} onChange={set("product")} placeholder="Masterclass" /></div>
          <div className="space-y-1.5"><Label htmlFor="rp-notes">Notes</Label><Input id="rp-notes" value={f.notes} onChange={set("notes")} /></div>
        </div>
        {record.isError ? <ProblemError error={record.error} title="JotForm did not take the payment" /> : null}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={record.isPending}>Cancel</Button>
          <Button onClick={() => record.mutate()} disabled={!ready || record.isPending}>{record.isPending ? <Loader2 className="mr-2 size-4 animate-spin" /> : <IndianRupee className="mr-2 size-4" />}Record payment</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
