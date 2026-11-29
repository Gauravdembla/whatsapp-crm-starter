"use client";

import { useMemo } from "react";
import type { TemplateDto } from "@/features/connections/types";
import { WhatsAppBubble } from "@/components/whatsapp-preview/whatsapp-bubble";
import { EmptyState } from "@/components/empty-state";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { FileText } from "lucide-react";
import { TokenInput } from "../token-picker";
import { namedParamKeys, type WizardState } from "../wizard-state";

interface Props {
  state: WizardState;
  update: (patch: Partial<WizardState>) => void;
  template: TemplateDto | undefined;
  loading?: boolean;
}

/** Substitutes `{{n}}` / `{{name}}` with the entered values so the bubble mirrors what recipients see (tokens stay highlighted). */
function fill(text: string | null, values: string[] | Record<string, string>) {
  if (!text) return null;
  return text.replace(/\{\{\s*(\w+)\s*\}\}/g, (m, k: string) => {
    const v = Array.isArray(values) ? values[Number(k) - 1] : values[k];
    return v && v.trim() ? v : m;
  });
}

export function VariablesStep({ state, update, template: t, loading }: Props) {
  const named = useMemo(() => namedParamKeys(t), [t]);
  if (loading) return <div className="grid gap-6 lg:grid-cols-5"><div className="space-y-4 lg:col-span-3">{Array.from({ length: 3 }).map((_, i) => <Skeleton key={i} className="h-10" />)}</div><Skeleton className="h-48 lg:col-span-2" /></div>;
  if (!t) return <EmptyState icon={FileText} title="Choose a template first" description="Variables come from the template's placeholders." />;

  const format = t.headerFormat.toUpperCase();
  const isMedia = format === "IMAGE" || format === "VIDEO" || format === "DOCUMENT";
  const paramButtons = t.buttons.filter((b) => b.has_param);
  const setBody = (i: number, v: string) => { const next = [...state.bodyParams]; while (next.length <= i) next.push(""); next[i] = v; update({ bodyParams: next }); };
  const nothing = t.bodyParamCount === 0 && t.headerParamCount === 0 && paramButtons.length === 0;

  const previewBody = named.length ? fill(t.bodyText, state.namedParams) : fill(t.bodyText, state.bodyParams);
  const previewHeader = format === "TEXT" ? fill(t.headerText, state.headerText ? [state.headerText] : []) : null;

  return (
    <div className="grid gap-6 lg:grid-cols-5">
      <div className="space-y-6 lg:col-span-3">
        {nothing ? <p className="text-sm text-muted-foreground">This template has no variables. Continue to preview.</p> : null}

        {format === "TEXT" && t.headerParamCount > 0 ? (
          <section className="space-y-2">
            <h3 className="text-sm font-medium">Header</h3>
            <Label htmlFor="var-header" className="text-xs text-muted-foreground">{t.headerText}</Label>
            <TokenInput id="var-header" value={state.headerText} onChange={(v) => update({ headerText: v })} placeholder="Header {{1}}" maxLength={60} />
          </section>
        ) : null}

        {isMedia ? (
          <section className="space-y-3">
            <h3 className="text-sm font-medium">Header {format.toLowerCase()}</h3>
            <div className="space-y-1.5">
              <Label htmlFor="var-media">Public {format.toLowerCase()} URL</Label>
              <Input id="var-media" type="url" placeholder="https://…" value={state.headerMedia.link} onChange={(e) => update({ headerMedia: { ...state.headerMedia, link: e.target.value } })} />
              <p className="text-xs text-muted-foreground">WhatsApp downloads this file once when sending starts, so the link must open without a login.</p>
            </div>
            {format === "DOCUMENT" ? (
              <div className="space-y-1.5">
                <Label htmlFor="var-filename">File name shown to recipients</Label>
                <Input id="var-filename" placeholder="brochure.pdf" value={state.headerMedia.filename} onChange={(e) => update({ headerMedia: { ...state.headerMedia, filename: e.target.value } })} />
              </div>
            ) : null}
          </section>
        ) : null}

        {t.bodyParamCount > 0 ? (
          <section className="space-y-3">
            <h3 className="text-sm font-medium">Body</h3>
            {named.length
              ? named.map((k) => (
                  <div key={k} className="space-y-1.5">
                    <Label htmlFor={`var-body-${k}`}><code>{`{{${k}}}`}</code></Label>
                    <TokenInput id={`var-body-${k}`} value={state.namedParams[k] ?? ""} onChange={(v) => update({ namedParams: { ...state.namedParams, [k]: v } })} />
                  </div>
                ))
              : Array.from({ length: t.bodyParamCount }).map((_, i) => (
                  <div key={i} className="space-y-1.5">
                    <Label htmlFor={`var-body-${i}`}><code>{`{{${i + 1}}}`}</code></Label>
                    <TokenInput id={`var-body-${i}`} value={state.bodyParams[i] ?? ""} onChange={(v) => setBody(i, v)} />
                  </div>
                ))}
          </section>
        ) : null}

        {paramButtons.length ? (
          <section className="space-y-3">
            <h3 className="text-sm font-medium">Buttons</h3>
            {paramButtons.map((b) => (
              <div key={b.index} className="space-y-1.5">
                <Label htmlFor={`var-btn-${b.index}`}>
                  {b.text ?? `Button ${b.index + 1}`} <span className="text-xs text-muted-foreground">· {b.type.toLowerCase().replace(/_/g, " ")}{b.url ? ` · ${b.url}` : ""}</span>
                </Label>
                <TokenInput id={`var-btn-${b.index}`} value={state.buttonParams[b.index] ?? ""} onChange={(v) => update({ buttonParams: { ...state.buttonParams, [b.index]: v } })} placeholder={b.type === "URL" ? "URL suffix" : b.type === "COPY_CODE" ? "Coupon code" : "Reply text"} />
              </div>
            ))}
          </section>
        ) : null}
      </div>
      <div className="lg:col-span-2">
        <p className="mb-2 text-xs text-muted-foreground">Live preview (tokens are merged per recipient at send time)</p>
        <WhatsAppBubble headerFormat={t.headerFormat} headerText={previewHeader ?? t.headerText} headerMediaUrl={isMedia ? state.headerMedia.link || null : null} body={previewBody} footer={t.footerText} buttons={t.buttons} />
      </div>
    </div>
  );
}
