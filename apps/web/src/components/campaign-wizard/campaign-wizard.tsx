"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, ArrowRight, Check, Loader2, Save, Send } from "lucide-react";
import { toast } from "sonner";
import { errorMessage } from "@/lib/api/problem";
import { useCampaign, useCampaignAction, useCreateCampaign, usePatchCampaign } from "@/features/campaigns/hooks";
import type { CampaignDto } from "@/features/campaigns/types";
import { useConnection, useTemplate } from "@/features/connections/hooks";
import { PageHeader } from "@/components/page-header";
import { ProblemError } from "@/components/problem-error";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { BackLink } from "@/components/back-link";
import { formatDateTime } from "@/lib/format/date";
import { cn } from "@/lib/utils";
import { STEPS, STEP_LABELS, audienceSummary, buildAudience, fromCampaign, initialState, istToIso, missingVariables, toCreateBody, toPatchBody, type Step, type WizardState } from "./wizard-state";
import { AudienceStep } from "./steps/audience-step";
import { ConnectionStep } from "./steps/connection-step";
import { TemplateStep } from "./steps/template-step";
import { VariablesStep } from "./steps/variables-step";
import { PreviewStep } from "./steps/preview-step";
import { ScheduleStep } from "./steps/schedule-step";

interface CampaignWizardProps {
  /** Existing draft/scheduled campaign to edit. */
  campaignId?: string;
  /** Campaign to copy settings from into a new draft. */
  duplicateFrom?: string;
}

function useWizardState(source: CampaignDto | undefined, mode: "edit" | "duplicate" | "new") {
  const [state, setState] = useState<WizardState>(initialState);
  const seeded = useRef(false);
  useEffect(() => {
    if (mode === "new" || !source || seeded.current) return;
    seeded.current = true;
    setState(fromCampaign(source, mode));
  }, [source, mode]);
  const update = useCallback((patch: Partial<WizardState>) => setState((s) => ({ ...s, ...patch })), []);
  return { state, update, setState, ready: mode === "new" || seeded.current };
}

export function CampaignWizard({ campaignId, duplicateFrom }: CampaignWizardProps) {
  const router = useRouter();
  const mode = campaignId ? "edit" : duplicateFrom ? "duplicate" : "new";
  const source = useCampaign(campaignId ?? duplicateFrom ?? null);
  const { state, update, setState, ready } = useWizardState(source.data, mode);
  const [step, setStep] = useState<Step>("audience");
  const template = useTemplate(state.templateId);
  const connection = useConnection(state.connectionId);
  const create = useCreateCampaign();
  const patch = usePatchCampaign();
  const act = useCampaignAction();
  const [saveError, setSaveError] = useState<unknown>(null);
  const saving = create.isPending || patch.isPending;
  const t = template.data;

  const stepIndex = STEPS.indexOf(step);
  const missing = useMemo(() => missingVariables(state, t), [state, t]);
  const canProceed: Record<Step, boolean> = {
    audience: buildAudience(state) !== null,
    connection: state.connectionId !== null,
    template: state.templateId !== null && t !== undefined,
    variables: missing.length === 0,
    preview: state.campaignId !== null && !saving,
    schedule: state.scheduleType === "immediate" || istToIso(state.scheduledAtLocal) !== null,
  };
  const draftReady = canProceed.audience && canProceed.connection && canProceed.template && state.name.trim().length > 0;
  const needed = stillNeeded(step, state, canProceed, missing, draftReady);

  /** Creates or updates the draft; returns the campaign id. */
  const save = useCallback(async (): Promise<string | null> => {
    setSaveError(null);
    try {
      if (state.campaignId) {
        const c = await patch.mutateAsync({ id: state.campaignId, body: toPatchBody(state, t) });
        return c.id;
      }
      const body = toCreateBody(state, t);
      if (!body) throw new Error("Complete audience, connection, template and name first");
      const c = await create.mutateAsync(body);
      setState((s) => ({ ...s, campaignId: c.id }));
      if (mode !== "edit") window.history.replaceState(null, "", `/campaigns/${c.id}/edit`);
      return c.id;
    } catch (e) {
      setSaveError(e);
      return null;
    }
  }, [state, t, patch, create, setState, mode]);

  const goTo = async (next: Step) => {
    if (next === "preview" || (next === "schedule" && step === "preview")) {
      if (next === "preview") {
        const id = await save();
        if (!id) return;
      }
    }
    setStep(next);
  };

  const saveDraft = () => save().then((id) => { if (id) toast.success("Draft saved"); }).catch(() => undefined);
  const submit = async () => {
    const id = await save();
    if (!id) return;
    act.mutateAsync({ id, action: "submit" }).then((c) => {
      toast.success(c.status === "scheduled" ? `Scheduled for ${formatDateTime(c.scheduledAt)}` : "Campaign submitted");
      router.push(`/campaigns/${id}`);
    }).catch((e: unknown) => toast.error(errorMessage(e)));
  };

  const editable = !source.data || source.data.status === "draft" || source.data.status === "scheduled" || mode === "duplicate";
  const summary = [
    { label: "Name", value: state.name || "—" },
    { label: "Audience", value: audienceSummary(state) },
    { label: "Connection", value: connection.data?.name ?? "—" },
    { label: "Template", value: t ? `${t.name} (${t.language})` : "—" },
    { label: "Schedule", value: state.scheduleType === "immediate" ? "Immediately" : istToIso(state.scheduledAtLocal) ? `${formatDateTime(istToIso(state.scheduledAtLocal))} IST` : "—" },
  ];

  if (source.isError) return <ProblemError error={source.error} />;
  if (!ready && source.isPending) return <div className="space-y-4"><Skeleton className="h-10 w-72" /><Skeleton className="h-96" /></div>;
  if (mode === "edit" && !editable) {
    return (
      <div className="space-y-4">
        <ProblemError error={new Error(`This campaign is ${source.data?.status}; only draft and scheduled campaigns can be edited.`)} title="Not editable" />
        <Button variant="outline" asChild><Link href={`/campaigns/${campaignId}`}>Open campaign</Link></Button>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <BackLink href="/campaigns">All campaigns</BackLink>
      <PageHeader
        title={mode === "edit" ? "Edit campaign" : "New campaign"}
        description={mode === "duplicate" ? `Copied from "${source.data?.name ?? "…"}". Adjust anything before submitting.` : "Six steps: audience, sender, template, variables, preview, schedule."}
        actions={
          <>
            <Button variant="outline" size="sm" onClick={saveDraft} disabled={!draftReady || saving}>{saving ? <Loader2 className="size-4 animate-spin" /> : <Save className="size-4" />} Save draft</Button>
          </>
        }
      />

      <div className="grid gap-4 sm:grid-cols-[1fr_auto] sm:items-end">
        <div className="space-y-1.5">
          <Label htmlFor="cw-name">Campaign name</Label>
          <Input id="cw-name" value={state.name} onChange={(e) => update({ name: e.target.value })} placeholder="e.g. 22 Sep evening webinar reminder" className="max-w-lg" />
        </div>
      </div>

      <ol className="flex flex-wrap gap-2" aria-label="Steps">
        {STEPS.map((s, i) => {
          const done = i < stepIndex && canProceed[s];
          const reachable = i <= stepIndex || STEPS.slice(0, i).every((p) => canProceed[p]);
          return (
            <li key={s}>
              <button
                type="button" disabled={!reachable || saving} onClick={() => goTo(s)} aria-current={s === step ? "step" : undefined}
                className={cn("flex items-center gap-2 rounded-full border px-3 py-1.5 text-sm transition-colors disabled:opacity-50", s === step ? "border-primary bg-primary text-primary-foreground" : done ? "border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-200" : "hover:bg-accent/40")}
              >
                <span className={cn("flex size-5 items-center justify-center rounded-full text-xs", s === step ? "bg-primary-foreground/20" : "bg-muted")}>{done ? <Check className="size-3" /> : i + 1}</span>
                {STEP_LABELS[s]}
              </button>
            </li>
          );
        })}
      </ol>

      <Card>
        <CardContent className="pt-6">
          {step === "audience" ? <AudienceStep state={state} update={update} /> : null}
          {step === "connection" ? <ConnectionStep state={state} update={update} /> : null}
          {step === "template" ? <TemplateStep state={state} update={update} /> : null}
          {step === "variables" ? <VariablesStep state={state} update={update} template={t} loading={template.isPending && state.templateId !== null} /> : null}
          {step === "preview" ? <PreviewStep state={state} saving={saving} saveError={saveError} headerMediaUrl={state.headerMedia.link || null} /> : null}
          {step === "schedule" ? <ScheduleStep state={state} update={update} summary={summary} /> : null}
        </CardContent>
      </Card>

      {saveError && step !== "preview" ? <ProblemError error={saveError} title="Couldn't save the draft" /> : null}
      {(step === "template" || step === "variables") && template.isError ? <ProblemError error={template.error} title="The chosen template couldn't be loaded — pick it again, or sync templates on its connection" /> : null}
      {needed.length && !saving ? <p className="text-sm text-muted-foreground">Still needed before you can continue: {needed.join(", ")}.</p> : null}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button variant="outline" onClick={() => goTo(STEPS[stepIndex - 1] ?? "audience")} disabled={stepIndex === 0 || saving}><ArrowLeft className="size-4" /> Back</Button>
        {step === "schedule" ? (
          <Button onClick={submit} disabled={!canProceed.schedule || !draftReady || saving || act.isPending}>
            {saving || act.isPending ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />} {state.scheduleType === "scheduled" ? "Schedule campaign" : "Submit campaign"}
          </Button>
        ) : (
          <Button onClick={() => goTo(STEPS[stepIndex + 1] ?? "schedule")} disabled={!canProceed[step] || (step === "variables" && !state.name.trim()) || saving}>
            {saving ? <Loader2 className="size-4 animate-spin" /> : null} {step === "variables" ? "Save & preview" : "Next"} <ArrowRight className="size-4" />
          </Button>
        )}
      </div>
    </div>
  );
}

/** Why the step's forward button is disabled, in words, so a greyed-out button never goes unexplained. */
function stillNeeded(step: Step, state: WizardState, canProceed: Record<Step, boolean>, missing: string[], draftReady: boolean): string[] {
  const name = state.name.trim() ? [] : ["a campaign name (at the top of the page)"];
  switch (step) {
    case "audience":
      return canProceed.audience ? [] : state.audienceMode === "audience" && state.audience.topUp && state.audience.limit === null ? ["how many people in all (top up needs a total)"] : ["who should get this campaign"];
    case "connection":
      return canProceed.connection ? [] : ["a sender"];
    case "template":
      return canProceed.template ? [] : ["a template"];
    case "variables":
      return [...missing, ...name];
    case "preview":
      return canProceed.preview ? [] : ["a saved draft — go back and press Save & preview"];
    case "schedule":
      return [...(canProceed.schedule ? [] : ["a start time"]), ...(draftReady ? [] : name.length ? name : ["the earlier steps"])];
  }
}
