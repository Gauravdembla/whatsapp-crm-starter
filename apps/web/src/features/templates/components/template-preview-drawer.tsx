"use client";

import type { TemplateDto } from "@/features/connections/types";
import { WhatsAppBubble } from "@/components/whatsapp-preview/whatsapp-bubble";
import { CopyButton } from "@/components/copy-button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { formatDateTime } from "@/lib/format/date";
import { CategoryBadge, LanguageBadge, TemplateStatusBadge } from "./template-badges";

const PARAM_STYLE: Record<string, string> = { positional: "numbered values", named: "named values" };

export function TemplatePreviewDrawer({ template, onClose }: { template: TemplateDto | null; onClose: () => void }) {
  const t = template;
  const paramButtons = t?.buttons.filter((b) => b.has_param) ?? [];
  return (
    <Sheet open={t !== null} onOpenChange={(o) => !o && onClose()}>
      <SheetContent className="flex w-full flex-col sm:max-w-lg">
        <SheetHeader>
          <SheetTitle className="flex flex-wrap items-center gap-2 font-mono text-base">{t?.name}</SheetTitle>
          <SheetDescription className="flex flex-wrap items-center gap-1.5">
            {t ? <TemplateStatusBadge status={t.status} /> : null}
            {t ? <CategoryBadge category={t.category} /> : null}
            {t ? <LanguageBadge language={t.language} /> : null}
          </SheetDescription>
        </SheetHeader>
        {t ? (
          <div className="flex-1 space-y-5 overflow-y-auto px-4 pb-4">
            <WhatsAppBubble headerFormat={t.headerFormat} headerText={t.headerText} body={t.bodyText} footer={t.footerText} buttons={t.buttons} />
            <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
              <dt className="text-muted-foreground">Header</dt>
              <dd className="capitalize">{t.headerFormat.toLowerCase()}{t.headerParamCount ? ` · ${t.headerParamCount} param` : ""}</dd>
              <dt className="text-muted-foreground">Body params</dt>
              <dd>{t.bodyParamCount} ({PARAM_STYLE[t.paramStyle] ?? t.paramStyle})</dd>
              <dt className="text-muted-foreground">Button params</dt>
              <dd>{paramButtons.length ? paramButtons.map((b) => `#${b.index} ${b.type.toLowerCase()}`).join(", ") : "None"}</dd>
              <dt className="text-muted-foreground">Meta template ID</dt>
              <dd className="flex items-center gap-1 font-mono text-xs">{t.metaTemplateId}<CopyButton value={t.metaTemplateId} label="Copy template ID" /></dd>
              <dt className="text-muted-foreground">Synced</dt>
              <dd>{formatDateTime(t.syncedAt)}</dd>
            </dl>
            <details className="text-sm">
              <summary className="cursor-pointer text-muted-foreground">Technical details (for the CRM team)</summary>
              <pre className="mt-2 max-h-72 overflow-auto rounded-md bg-muted p-3 font-mono text-xs">{JSON.stringify(t.components, null, 2)}</pre>
            </details>
          </div>
        ) : null}
      </SheetContent>
    </Sheet>
  );
}
