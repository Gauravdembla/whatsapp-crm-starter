"use client";

import { useRef, useState } from "react";
import { FileSpreadsheet, Loader2, UploadCloud } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

interface DropzoneProps {
  onFile: (file: File) => void;
  isUploading?: boolean;
  accept?: string;
  maxBytes?: number;
  className?: string;
}

export const formatBytes = (n: number) => (n < 1024 ? `${n} B` : n < 1024 ** 2 ? `${(n / 1024).toFixed(1)} KB` : n < 1024 ** 3 ? `${(n / 1024 ** 2).toFixed(1)} MB` : `${(n / 1024 ** 3).toFixed(2)} GB`);

/** Drag-and-drop (or click) CSV picker. Validates extension and size locally, then hands the file up. */
export function Dropzone({ onFile, isUploading, accept = ".csv,text/csv", maxBytes = 500 * 1024 * 1024, className }: DropzoneProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [picked, setPicked] = useState<File | null>(null);

  const take = (file: File | undefined) => {
    setError(null);
    if (!file) return;
    if (!/\.csv$/i.test(file.name) && file.type !== "text/csv") return setError("Only .csv files are supported.");
    if (file.size > maxBytes) return setError(`File is larger than ${formatBytes(maxBytes)}.`);
    setPicked(file);
    onFile(file);
  };

  return (
    <div
      role="button"
      tabIndex={0}
      aria-label="Upload a CSV file"
      onClick={() => inputRef.current?.click()}
      onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && inputRef.current?.click()}
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        take(e.dataTransfer.files[0]);
      }}
      className={cn(
        "flex cursor-pointer flex-col items-center justify-center rounded-lg border-2 border-dashed px-6 py-12 text-center transition-colors",
        over ? "border-primary bg-primary/5" : "border-border hover:bg-muted/40",
        className,
      )}
    >
      <input ref={inputRef} type="file" accept={accept} className="sr-only" onChange={(e) => take(e.target.files?.[0])} />
      {isUploading ? <Loader2 className="mb-3 size-8 animate-spin text-muted-foreground" aria-hidden /> : picked ? <FileSpreadsheet className="mb-3 size-8 text-muted-foreground" aria-hidden /> : <UploadCloud className="mb-3 size-8 text-muted-foreground" aria-hidden />}
      {picked ? (
        <p className="text-sm">
          <span className="font-medium">{picked.name}</span> <span className="text-muted-foreground">· {formatBytes(picked.size)}</span>
        </p>
      ) : (
        <p className="text-sm">
          <span className="font-medium">Drop a CSV here</span> or click to choose
        </p>
      )}
      <p className="mt-1 text-xs text-muted-foreground">{isUploading ? "Uploading and reading headers…" : `A CSV file with column names in the first row (in Excel: Save as → CSV UTF-8), up to ${formatBytes(maxBytes)}.`}</p>
      {error ? <p className="mt-2 text-xs text-destructive">{error}</p> : null}
      {!picked && !isUploading ? (
        <Button type="button" variant="outline" size="sm" className="mt-4" onClick={(e) => (e.stopPropagation(), inputRef.current?.click())}>
          Choose file
        </Button>
      ) : null}
    </div>
  );
}
