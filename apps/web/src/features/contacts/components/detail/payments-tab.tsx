"use client";

import { useState } from "react";
import { IndianRupee, Loader2, Plus } from "lucide-react";
import type { PaymentDto, PaymentTotals } from "@/lib/api/dto";
import { formatDateTime } from "@/lib/format/date";
import { EmptyState } from "@/components/empty-state";
import { ProblemError } from "@/components/problem-error";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useHasRole } from "@/components/auth/require-role";
import { RecordPaymentDialog } from "@/features/payments/components/record-payment-dialog";
import { useContact, useContactPayments } from "../../hooks";

const STATUS_TONE: Record<string, string> = {
  captured: "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300",
  authorised: "bg-sky-100 text-sky-800 dark:bg-sky-500/15 dark:text-sky-300",
  pending: "bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300",
  refunded: "bg-violet-100 text-violet-800 dark:bg-violet-500/15 dark:text-violet-300",
  failed: "bg-red-100 text-red-800 dark:bg-red-500/15 dark:text-red-300",
};
/** A generated key is an internal detail; what the sheet called the payment is what to show. */
function reference(p: PaymentDto): string {
  const noted = (p.metadata as { paymentReference?: unknown } | null)?.paymentReference;
  if (typeof noted === "string" && noted) return noted;
  if (p.externalId && !p.externalId.startsWith("sheet:")) return p.externalId;
  return "—";
}

const PROVIDER: Record<string, string> = { razorpay: "Razorpay", tagmango: "TagMango", manual: "Manual", other: "Other" };

/** Amounts arrive as decimal strings so nothing rounds through a float; only the grouping is formatted. */
function money(amount: string, currency: string) {
  const n = Number(amount);
  if (!Number.isFinite(n)) return `${currency} ${amount}`;
  try {
    return new Intl.NumberFormat("en-IN", { style: "currency", currency, maximumFractionDigits: 2 }).format(n);
  } catch {
    return `${currency} ${amount}`;
  }
}

function Totals({ totals }: { totals: PaymentTotals }) {
  return (
    <Card>
      <CardContent className="flex flex-wrap items-end justify-between gap-4 p-5">
        <div>
          <p className="text-sm text-muted-foreground">Lifetime value</p>
          <p className="mt-1 text-3xl font-semibold tabular-nums tracking-tight">{money(totals.lifetimeValue, totals.currency)}</p>
          <p className="mt-1 text-xs text-muted-foreground">Captured payments only. Refunded and failed ones stay on the trail below.</p>
        </div>
        <div className="flex gap-6 text-sm">
          <div>
            <p className="text-muted-foreground">Payments</p>
            <p className="font-medium tabular-nums">{totals.count}</p>
          </div>
          <div>
            <p className="text-muted-foreground">Captured</p>
            <p className="font-medium tabular-nums">{totals.capturedCount}</p>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

export function PaymentsTab({ contactId }: { contactId: string }) {
  const q = useContactPayments(contactId);
  const contact = useContact(contactId);
  const canRecord = useHasRole(["admin", "manager"]);
  const [recording, setRecording] = useState(false);
  if (q.isError) return <ProblemError error={q.error} />;
  if (q.isPending) return <Skeleton className="h-56 w-full" />;
  const rows: PaymentDto[] = q.data.pages.flatMap((p) => p.data);
  const totals = q.data.pages[0]!.totals;
  const c = contact.data;

  return (
    <div className="space-y-4">
      {canRecord ? (
        <div className="flex justify-end">
          <Button variant="outline" onClick={() => setRecording(true)}><Plus className="mr-2 size-4" />Record a payment</Button>
          <RecordPaymentDialog open={recording} onOpenChange={setRecording} payer={{ id: contactId, name: c?.name ?? null, phone: c?.phoneLegacy ?? c?.phone ?? null, email: c?.email ?? null }} />
        </div>
      ) : null}
      <Totals totals={totals} />
      {rows.length === 0 ? (
        <EmptyState
          icon={IndianRupee}
          title="No payments yet"
          description="Payments appear here once they come in from the payments sheet, Razorpay or TagMango."
        />
      ) : (
        <div className="rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Paid</TableHead>
                <TableHead className="text-right">Amount</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Provider</TableHead>
                <TableHead>Product</TableHead>
                <TableHead>Reference</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((p) => (
                <TableRow key={p.id}>
                  <TableCell className="whitespace-nowrap">{formatDateTime(p.paidAt)}</TableCell>
                  <TableCell className="text-right font-medium tabular-nums">{money(p.amount, p.currency)}</TableCell>
                  <TableCell>
                    <Badge variant="outline" className={`border-transparent capitalize ${STATUS_TONE[p.status] ?? ""}`}>
                      {p.status}
                    </Badge>
                  </TableCell>
                  <TableCell>{PROVIDER[p.provider] ?? p.provider}</TableCell>
                  <TableCell className="max-w-48 truncate" title={p.product ?? undefined}>
                    {p.product ?? "—"}
                  </TableCell>
                  <TableCell className="font-mono text-xs text-muted-foreground" title={p.description ?? undefined}>
                    {reference(p)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      {q.hasNextPage ? (
        <Button variant="outline" onClick={() => void q.fetchNextPage()} disabled={q.isFetchingNextPage}>
          {q.isFetchingNextPage ? <Loader2 className="size-4 animate-spin" /> : null} Load more
        </Button>
      ) : null}
    </div>
  );
}
