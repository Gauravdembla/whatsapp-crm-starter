"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { ArrowLeft, ArrowRight, Loader2, Play } from "lucide-react";
import { toast } from "sonner";
import type { ImportConstants, ImportDto, MappingResult } from "@/lib/api/dto";
import { errorMessage } from "@/lib/api/problem";
import { Dropzone } from "@/components/import-wizard/dropzone";
import { ProblemError } from "@/components/problem-error";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import { useCustomFields } from "@/features/contacts/reference";
import { useApplyImport, useSetImportMapping, useUploadImport } from "../hooks";
import { DryRunResult } from "./dry-run-result";
import { MappingStep, type MappingState } from "./mapping-step";
import { DEFAULT_OPTIONS, OptionsStep } from "./options-step";

type Step = "upload" | "map" | "review";
const STEPS: { id: Step; label: string }[] = [
  { id: "upload", label: "Upload" },
  { id: "map", label: "Map columns & options" },
  { id: "review", label: "Dry run & apply" },
];

export function ImportWizard() {
  const router = useRouter();
  const upload = useUploadImport();
  const [imp, setImp] = useState<ImportDto | null>(null);
  const [step, setStep] = useState<Step>("upload");
  const [mapping, setMapping] = useState<MappingState>({});
  const [options, setOptions] = useState(DEFAULT_OPTIONS);
  const [constants, setConstants] = useState<ImportConstants>({});
  const [result, setResult] = useState<MappingResult | null>(null);
  const defs = useCustomFields();

  const onFile = async (file: File) => {
    try {
      const r = await upload.mutateAsync(file);
      setImp(r);
      setMapping(r.mapping ?? r.suggestedMapping ?? Object.fromEntries(r.headers.map((h) => [h, null])));
      if (r.options) setOptions(r.options);
      if (r.constants) setConstants(r.constants);
      setStep("map");
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>New import</CardTitle>
        <CardDescription>Upload a CSV, map its columns, validate a sample, then apply. The full run is a background job you can watch.</CardDescription>
        <ol className="mt-2 flex flex-wrap gap-2 text-xs">
          {STEPS.map((s, i) => {
            const active = s.id === step;
            const done = STEPS.findIndex((x) => x.id === step) > i;
            return (
              <li key={s.id} className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 ${active ? "border-primary bg-primary/10 font-medium" : done ? "text-muted-foreground line-through" : "text-muted-foreground"}`}>
                <span className="tabular-nums">{i + 1}</span> {s.label}
              </li>
            );
          })}
        </ol>
      </CardHeader>
      <CardContent className="space-y-6">
        {step === "upload" ? (
          <>
            <Dropzone onFile={onFile} isUploading={upload.isPending} />
            {upload.isError ? <ProblemError error={upload.error} /> : null}
          </>
        ) : null}
        {imp && step === "map" ? <MapAndOptions imp={imp} mapping={mapping} setMapping={setMapping} options={options} setOptions={setOptions} constants={constants} setConstants={setConstants} customFields={defs.data ?? []} onBack={() => setStep("upload")} onValidated={(r) => (setResult(r), setStep("review"))} /> : null}
        {imp && step === "review" && result ? <Review imp={imp} result={result} onBack={() => setStep("map")} onApplied={(id) => router.push(`/contacts/import/${id}`)} /> : null}
      </CardContent>
    </Card>
  );
}

export interface MapProps {
  imp: Pick<ImportDto, "id" | "headers" | "sampleRows" | "originalFilename" | "rowCountEstimate">;
  mapping: MappingState;
  setMapping: (m: MappingState) => void;
  options: typeof DEFAULT_OPTIONS;
  setOptions: (o: typeof DEFAULT_OPTIONS) => void;
  constants: ImportConstants;
  setConstants: (c: ImportConstants) => void;
  customFields: NonNullable<ReturnType<typeof useCustomFields>["data"]>;
  onBack?: () => void;
  onValidated: (r: MappingResult) => void;
  /** Wording of the forward button; a sheet import checks every row instead of a sample. */
  submitLabel?: string;
}

export function MapAndOptions({ imp, mapping, setMapping, options, setOptions, constants, setConstants, customFields, onBack, onValidated, submitLabel = "Validate sample" }: MapProps) {
  const save = useSetImportMapping(imp.id);
  const targets = Object.values(mapping);
  const ready = (targets.includes("phone") || targets.includes("email")) && Object.values(constants).every((v) => v.trim());
  const validate = async () => {
    try {
      const r = await save.mutateAsync({ mapping, options, constants });
      onValidated(r);
    } catch {
      /* ProblemError */
    }
  };
  return (
    <div className="space-y-6">
      <MappingStep imp={imp} customFields={customFields} mapping={mapping} onChange={setMapping} constants={constants} onConstantsChange={setConstants} />
      <Separator />
      <div>
        <h3 className="mb-3 text-sm font-medium">Options</h3>
        <OptionsStep value={options} onChange={setOptions} />
      </div>
      {save.isError ? <ProblemError error={save.error} /> : null}
      <div className="flex justify-between">
        {onBack ? (
          <Button variant="ghost" onClick={onBack}>
            <ArrowLeft className="size-4" /> Back
          </Button>
        ) : <span />}
        <Button onClick={validate} disabled={!ready || save.isPending}>
          {save.isPending ? <Loader2 className="size-4 animate-spin" /> : null} {submitLabel} <ArrowRight className="size-4" />
        </Button>
      </div>
    </div>
  );
}

function Review({ imp, result, onBack, onApplied }: { imp: ImportDto; result: MappingResult; onBack: () => void; onApplied: (id: string) => void }) {
  const apply = useApplyImport(imp.id);
  const start = async () => {
    try {
      const r = await apply.mutateAsync();
      toast.success("Import started");
      onApplied(r.importId);
    } catch {
      /* ProblemError */
    }
  };
  return (
    <div className="space-y-6">
      <DryRunResult result={result} rowCountEstimate={imp.rowCountEstimate} />
      {apply.isError ? <ProblemError error={apply.error} /> : null}
      <div className="flex justify-between">
        <Button variant="ghost" onClick={onBack}>
          <ArrowLeft className="size-4" /> Change mapping
        </Button>
        <Button onClick={start} disabled={apply.isPending || result.valid === 0}>
          {apply.isPending ? <Loader2 className="size-4 animate-spin" /> : <Play className="size-4" />} Apply import
        </Button>
      </div>
    </div>
  );
}
