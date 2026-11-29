import { AlertCircle } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { CopyButton } from "@/components/copy-button";
import { explainError } from "@/lib/api/problem";
import type { Explained } from "@/lib/api/explain";
import { cn } from "@/lib/utils";

interface ProblemErrorProps {
  error: unknown;
  /** Override the heading; defaults to a plain-language title for the failure. */
  title?: string;
  className?: string;
  compact?: boolean;
}

function FieldList({ fields }: { fields: Explained["fields"] }) {
  if (!fields.length) return null;
  return (
    <ul className="mt-1 list-disc pl-4">
      {fields.map((f, i) => (
        <li key={i}>
          {f.label ? <span className="font-medium">{f.label}</span> : null} {f.message}
        </li>
      ))}
    </ul>
  );
}

export function ErrorReference({ id }: { id: string }) {
  return (
    <div className="mt-1 flex flex-wrap items-center gap-1 text-xs opacity-80">
      Error reference for the CRM team: <span className="font-mono">{id}</span>
      <CopyButton value={id} label="Copy error reference" />
    </div>
  );
}

/** Renders any thrown error as an alert in plain words, listing the fields to fix when there are some. */
export function ProblemError({ error, title, className, compact }: ProblemErrorProps) {
  if (!error) return null;
  const x = explainError(error);
  const reference = x.forTeam ? x.reference : undefined;
  if (compact) {
    return (
      <div role="alert" className={cn("flex items-start gap-1.5 text-sm text-destructive", className)}>
        <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden />
        <div className="min-w-0">
          <div>{x.message}</div>
          <FieldList fields={x.fields} />
          {reference ? <ErrorReference id={reference} /> : null}
        </div>
      </div>
    );
  }
  return (
    <Alert variant="destructive" className={className}>
      <AlertCircle className="size-4" aria-hidden />
      <AlertTitle>{title ?? x.title}</AlertTitle>
      <AlertDescription>
        <div>{x.message}</div>
        <FieldList fields={x.fields} />
        {x.reference ? <ErrorReference id={x.reference} /> : null}
      </AlertDescription>
    </Alert>
  );
}
