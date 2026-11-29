"use client";

import { useMemo, useState } from "react";
import { useCampaignPreview } from "@/features/campaigns/hooks";
import type { SampleContext } from "@/features/campaigns/types";
import { TestSendDialog } from "@/features/campaigns/components/test-send-dialog";
import { WhatsAppBubble } from "@/components/whatsapp-preview/whatsapp-bubble";
import { ProblemError } from "@/components/problem-error";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Loader2 } from "lucide-react";
import type { WizardState } from "../wizard-state";

interface Props {
  state: WizardState;
  /** True while the draft is being created/updated before the preview can run. */
  saving: boolean;
  saveError: unknown;
  headerMediaUrl: string | null;
}

const SAMPLE_FIELDS: { key: keyof Omit<SampleContext, "cf">; label: string; placeholder: string }[] = [
  { key: "name", label: "Name", placeholder: "Sample Name" },
  { key: "email", label: "Email", placeholder: "sample@example.com" },
  { key: "phone", label: "Phone", placeholder: "+919999999999" },
  { key: "batchLabel", label: "Batch label", placeholder: "Batch-1" },
];

export function PreviewStep({ state, saving, saveError, headerMediaUrl }: Props) {
  const [sampleInput, setSampleInput] = useState<Record<string, string>>({});
  const sample = useMemo<SampleContext | undefined>(() => {
    const entries = Object.entries(sampleInput).filter(([, v]) => v.trim());
    return entries.length ? (Object.fromEntries(entries) as SampleContext) : undefined;
  }, [sampleInput]);
  const q = useCampaignPreview(saving ? null : state.campaignId, sample);

  if (saveError) return <ProblemError error={saveError} title="Couldn't save the draft" />;
  if (saving || !state.campaignId) return <div className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" /> Saving draft…</div>;

  return (
    <div className="grid gap-6 lg:grid-cols-5">
      <div className="space-y-4 lg:col-span-2">
        <div>
          <h3 className="text-sm font-medium">Sample recipient</h3>
          <p className="text-xs text-muted-foreground">Merge tokens are rendered with these values. Leave blank for defaults.</p>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-1">
          {SAMPLE_FIELDS.map((f) => (
            <div key={f.key} className="space-y-1">
              <Label htmlFor={`sample-${f.key}`} className="text-xs">{f.label}</Label>
              <Input id={`sample-${f.key}`} placeholder={f.placeholder} value={sampleInput[f.key] ?? ""} onChange={(e) => setSampleInput((s) => ({ ...s, [f.key]: e.target.value }))} />
            </div>
          ))}
        </div>
        <TestSendDialog campaignId={state.campaignId} sample={sample} />
      </div>
      <div className="lg:col-span-3">
        <Tabs defaultValue="bubble">
          <TabsList>
            <TabsTrigger value="bubble">Message</TabsTrigger>
            <TabsTrigger value="payload">Technical view (for the CRM team)</TabsTrigger>
          </TabsList>
          <TabsContent value="bubble">
            {q.isPending ? <Skeleton className="h-56 w-full" /> : q.isError ? <ProblemError error={q.error} /> : (
              <WhatsAppBubble
                headerFormat={q.data.headerFormat}
                headerText={q.data.header}
                headerMediaUrl={headerMediaUrl}
                body={q.data.body}
                footer={q.data.footer}
                buttons={q.data.buttons.map((b) => ({ type: b.type, text: b.text }))}
              />
            )}
          </TabsContent>
          <TabsContent value="payload">
            {q.isPending ? <Skeleton className="h-56 w-full" /> : q.isError ? <ProblemError error={q.error} /> : (
              <pre className="max-h-[28rem] overflow-auto rounded-md bg-muted p-3 font-mono text-xs">{JSON.stringify(q.data.message, null, 2)}</pre>
            )}
          </TabsContent>
        </Tabs>
      </div>
    </div>
  );
}
