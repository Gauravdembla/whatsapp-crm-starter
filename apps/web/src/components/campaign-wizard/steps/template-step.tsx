"use client";

import { useMemo, useState } from "react";
import { FileText, Search } from "lucide-react";
import { useConnectionTemplates } from "@/features/connections/hooks";
import type { TemplateDto } from "@/features/connections/types";
import { CategoryBadge, LanguageBadge } from "@/features/templates/components/template-badges";
import { WhatsAppBubble } from "@/components/whatsapp-preview/whatsapp-bubble";
import { ProblemError } from "@/components/problem-error";
import { EmptyState } from "@/components/empty-state";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import type { WizardState } from "../wizard-state";

interface Props {
  state: WizardState;
  update: (patch: Partial<WizardState>) => void;
}

export function TemplateStep({ state, update }: Props) {
  const q = useConnectionTemplates(state.connectionId, { status: "APPROVED" });
  const [search, setSearch] = useState("");
  const rows = useMemo(() => {
    const s = search.trim().toLowerCase();
    return (q.data ?? []).filter((t) => !s || t.name.toLowerCase().includes(s) || (t.bodyText ?? "").toLowerCase().includes(s));
  }, [q.data, search]);
  const selected = (q.data ?? []).find((t) => t.id === state.templateId) ?? null;

  if (!state.connectionId) return <EmptyState icon={FileText} title="Choose a connection first" description="Templates are cached per sender number." />;
  if (q.isError) return <ProblemError error={q.error} />;

  const pick = (t: TemplateDto) => update({ templateId: t.id, ...(t.id !== state.templateId ? { bodyParams: [], namedParams: {}, headerText: "", headerMedia: { link: "", filename: "" }, buttonParams: {} } : {}) });

  return (
    <div className="grid gap-6 lg:grid-cols-5">
      <div className="space-y-3 lg:col-span-3">
        <div className="relative max-w-sm">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search approved templates" className="pl-8" aria-label="Search templates" />
        </div>
        {q.isPending ? <div className="space-y-2">{Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-16" />)}</div>
          : rows.length === 0 ? <EmptyState icon={FileText} title={search ? "No templates match" : "No approved templates"} description="Sync templates on the connection page, or pick another sender." />
          : (
            <ul className="max-h-[28rem] space-y-2 overflow-y-auto pr-1" role="listbox" aria-label="Templates">
              {rows.map((t) => (
                <li key={t.id}>
                  <button
                    type="button" role="option" aria-selected={state.templateId === t.id} onClick={() => pick(t)}
                    className={cn("w-full rounded-lg border p-3 text-left transition-colors hover:bg-accent/40", state.templateId === t.id && "border-primary bg-accent/40 ring-1 ring-primary")}
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-sm font-medium">{t.name}</span>
                      <LanguageBadge language={t.language} />
                      <CategoryBadge category={t.category} />
                      <span className="ml-auto text-xs text-muted-foreground">{t.bodyParamCount} params · {t.headerFormat.toLowerCase()} header</span>
                    </div>
                    <p className="mt-1 line-clamp-2 text-xs text-muted-foreground">{t.bodyText}</p>
                  </button>
                </li>
              ))}
            </ul>
          )}
      </div>
      <div className="lg:col-span-2">
        {selected ? (
          <WhatsAppBubble headerFormat={selected.headerFormat} headerText={selected.headerText} body={selected.bodyText} footer={selected.footerText} buttons={selected.buttons} />
        ) : (
          <div className="flex h-48 items-center justify-center rounded-lg border border-dashed text-sm text-muted-foreground">Select a template to preview it</div>
        )}
      </div>
    </div>
  );
}
