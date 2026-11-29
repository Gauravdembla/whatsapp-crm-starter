"use client";

import { ExternalLink, Mail, Phone } from "lucide-react";
import type { ContactDetailDto } from "@/lib/api/dto";
import { formatDateTime, formatRelative } from "@/lib/format/date";
import { formatPhone, phoneHref } from "@/lib/format/phone";
import { CopyButton } from "@/components/copy-button";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { LifecycleBadge, SuppressedBadge } from "../lifecycle-badge";
import { ContactActions } from "./contact-actions";

const initialsOf = (name: string | null) =>
  (name ?? "")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? "")
    .join("") || "?";

export function ContactHeader({ contact }: { contact: ContactDetailDto }) {
  const wa = phoneHref(contact.whatsapp ?? contact.phone);
  return (
    <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
      <div className="flex min-w-0 items-start gap-4">
        <Avatar className="size-12">
          <AvatarFallback className="text-sm">{initialsOf(contact.name)}</AvatarFallback>
        </Avatar>
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="truncate text-2xl font-semibold tracking-tight">{contact.name || <span className="text-muted-foreground">Unnamed contact</span>}</h1>
            <LifecycleBadge lifecycle={contact.lifecycle} />
            {contact.suppressed ? <SuppressedBadge /> : null}
            {contact.deletedAt ? <span className="text-xs text-destructive">Deleted {formatRelative(contact.deletedAt)}</span> : null}
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground">
            {contact.phone ? (
              <span className="inline-flex items-center gap-1">
                <Phone className="size-3.5" aria-hidden />
                <span className="tabular-nums text-foreground">{formatPhone(contact.phone)}</span>
                <CopyButton value={contact.phoneLegacy ?? contact.phone} label="Copy phone" />
                {wa ? (
                  <a href={wa} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 text-emerald-700 hover:underline dark:text-emerald-400" aria-label="Open in WhatsApp">
                    wa.me <ExternalLink className="size-3" aria-hidden />
                  </a>
                ) : null}
              </span>
            ) : null}
            {contact.whatsapp && contact.whatsapp !== contact.phone ? <span className="text-xs">WhatsApp {formatPhone(contact.whatsapp)}</span> : null}
            {contact.email ? (
              <span className="inline-flex items-center gap-1">
                <Mail className="size-3.5" aria-hidden />
                <a href={`mailto:${contact.email}`} className="text-foreground hover:underline">
                  {contact.email}
                </a>
                <CopyButton value={contact.email} label="Copy email" />
              </span>
            ) : null}
          </div>
          {/* One line, one format. The exact instants stay available on hover. */}
          <p className="text-xs text-muted-foreground">
            <span title={formatDateTime(contact.createdAt)}>Created {formatRelative(contact.createdAt)}</span>
            {" · "}
            <span title={formatDateTime(contact.updatedAt)}>updated {formatRelative(contact.updatedAt)}</span>
            {contact.legacyId ? ` · Legacy ID ${contact.legacyId}` : ""}
          </p>
        </div>
      </div>
      <ContactActions contact={contact} />
    </div>
  );
}
