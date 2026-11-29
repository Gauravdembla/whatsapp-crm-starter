"use client";

import Link from "next/link";
import type { ContactDetailDto, CustomFieldDto } from "@/lib/api/dto";
import { formatDate, formatDateTime, formatRelative } from "@/lib/format/date";
import { formatPhone } from "@/lib/format/phone";
import { formatCount } from "@/components/stat-tile";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { ProblemError } from "@/components/problem-error";
import { fieldLabel } from "@/lib/api/explain";
import { useCustomFields } from "../../reference";
import { LIFECYCLE_LABEL } from "../lifecycle-badge";
import { TagsEditor } from "./tags-editor";

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[9rem_1fr] gap-2 py-1.5 text-sm">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words">{value ?? <span className="text-muted-foreground">—</span>}</dd>
    </div>
  );
}

const renderValue = (def: CustomFieldDto, v: unknown) => {
  if (v === null || v === undefined || v === "") return null;
  if (typeof v === "boolean") return v ? "Yes" : "No";
  if (def.type === "date") return formatDate(String(v));
  if (def.type === "datetime") return formatDateTime(String(v));
  const s = String(v);
  return /^https?:\/\//.test(s) ? (
    <a href={s} target="_blank" rel="noreferrer" className="break-all underline underline-offset-2">
      {s}
    </a>
  ) : (
    s
  );
};

/** Without the field list the values are still worth showing, under names made from their keys. */
function UnlabelledFields({ error, values }: { error: unknown; values: ContactDetailDto["customFields"] }) {
  const filled = Object.entries(values).filter(([, v]) => v !== undefined && v !== null && v !== "");
  return (
    <Card className="lg:col-span-2">
      <CardHeader>
        <CardTitle className="text-base">Custom fields</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <ProblemError error={error} title="Field names couldn't be loaded — values are shown under their internal names" />
        {filled.length ? (
          <dl className="divide-y">
            {filled.map(([k, v]) => (
              <Row key={k} label={fieldLabel(k)} value={typeof v === "boolean" ? (v ? "Yes" : "No") : String(v)} />
            ))}
          </dl>
        ) : null}
      </CardContent>
    </Card>
  );
}

function CustomGroup({ title, defs, values, loading }: { title: string; defs: CustomFieldDto[]; values: ContactDetailDto["customFields"]; loading: boolean }) {
  const filled = defs.filter((d) => values[d.key] !== undefined && values[d.key] !== null && values[d.key] !== "");
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{title}</CardTitle>
      </CardHeader>
      <CardContent>
        {loading ? (
          <Skeleton className="h-16 w-full" />
        ) : filled.length ? (
          <dl className="divide-y">
            {filled.map((d) => (
              <Row key={d.id} label={d.label} value={renderValue(d, values[d.key])} />
            ))}
          </dl>
        ) : (
          <p className="text-sm text-muted-foreground">Nothing set. Use Edit to fill these in.</p>
        )}
      </CardContent>
    </Card>
  );
}

export function OverviewTab({ contact }: { contact: ContactDetailDto }) {
  const defs = useCustomFields();
  const promoted = (defs.data ?? []).filter((d) => d.storage === "column");
  const other = (defs.data ?? []).filter((d) => d.storage !== "column");
  const usage = contact.campaignUsage;
  const stats = contact.messageStats;

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Core</CardTitle>
        </CardHeader>
        <CardContent>
          <dl className="divide-y">
            <Row label="Name" value={contact.name} />
            <Row label="Phone" value={contact.phone ? <span className="tabular-nums">{formatPhone(contact.phone)}</span> : null} />
            <Row label="WhatsApp" value={contact.whatsapp ? <span className="tabular-nums">{formatPhone(contact.whatsapp)}</span> : null} />
            <Row label="Email" value={contact.email} />
            <Row label="Lifecycle" value={LIFECYCLE_LABEL[contact.lifecycle]} />
            <Row label="Attachment" value={contact.personalisedAttachment} />
            <Row label="Tags" value={<TagsEditor contact={contact} />} />
          </dl>
        </CardContent>
      </Card>

      <div className="space-y-4">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Campaign usage</CardTitle>
          </CardHeader>
          <CardContent>
            <dl className="divide-y">
              <Row label="Times exported" value={<span className="tabular-nums">{formatCount(usage.count)}</span>} />
              <Row label="Last export" value={usage.lastAt ? <span title={formatDateTime(usage.lastAt)}>{formatRelative(usage.lastAt)}</span> : "Never (fresh)"} />
              <Row label="Batch label" value={usage.batchLabel} />
            </dl>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="text-base">WhatsApp delivery</CardTitle>
          </CardHeader>
          <CardContent>
            {stats ? (
              <div className="grid grid-cols-4 gap-2 text-center">
                {(["sent", "delivered", "read", "failed"] as const).map((k) => (
                  <div key={k} className="rounded-md bg-muted/50 p-2">
                    <p className="text-lg font-semibold tabular-nums">{formatCount(stats[k])}</p>
                    <p className="text-xs text-muted-foreground capitalize">{k}</p>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">No messages sent to this contact yet.</p>
            )}
            {contact.suppressed ? (
              <p className="mt-3 text-xs text-destructive">
                Suppressed {contact.suppressedAt ? formatRelative(contact.suppressedAt) : ""} —{" "}
                <Link href="/contacts/suppression" className="underline">
                  suppression list
                </Link>
              </p>
            ) : null}
          </CardContent>
        </Card>
      </div>

      {defs.isError ? (
        <UnlabelledFields error={defs.error} values={contact.customFields} />
      ) : (
        <>
          <CustomGroup title="Attribution" defs={promoted} values={contact.customFields} loading={defs.isPending} />
          <CustomGroup title="Other custom fields" defs={other} values={contact.customFields} loading={defs.isPending} />
        </>
      )}
    </div>
  );
}
