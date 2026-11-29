import { CopyButton } from "@/components/copy-button";
import { cn } from "@/lib/utils";

interface JsonBlockProps {
  title?: string;
  value: unknown;
  className?: string;
  maxHeight?: string;
  emptyText?: string;
}

function isEmpty(v: unknown) {
  if (v === null || v === undefined) return true;
  if (Array.isArray(v)) return v.length === 0;
  if (typeof v === "object") return Object.keys(v as object).length === 0;
  return false;
}

/** Pretty-printed JSON with a copy button; used by payload/changes drawers. */
export function JsonBlock({ title, value, className, maxHeight = "24rem", emptyText = "None" }: JsonBlockProps) {
  const text = isEmpty(value) ? "" : JSON.stringify(value, null, 2);
  return (
    <section className={cn("min-w-0", className)}>
      {title ? (
        <div className="mb-1 flex items-center justify-between">
          <h4 className="text-sm font-medium">{title}</h4>
          {text ? <CopyButton value={text} label={`Copy ${title.toLowerCase()}`} /> : null}
        </div>
      ) : null}
      {text ? (
        <pre className="overflow-auto rounded-md bg-muted p-3 font-mono text-xs leading-relaxed" style={{ maxHeight }}>
          {text}
        </pre>
      ) : (
        <p className="text-xs text-muted-foreground">{emptyText}</p>
      )}
    </section>
  );
}

/** Definition-list cell used inside drawers and cards. */
export function Field({ label, value, className }: { label: string; value: React.ReactNode; className?: string }) {
  return (
    <div className={cn("min-w-0", className)}>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 break-words">{value ?? "—"}</dd>
    </div>
  );
}
