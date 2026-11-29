const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export interface EmailResult {
  ok: boolean;
  value?: string;   // lowercased, trimmed
  raw: string;
}

export function normaliseEmail(input: unknown): EmailResult {
  const raw = input == null ? '' : String(input);
  const v = raw.trim().toLowerCase();
  if (!v) return { ok: false, raw };
  if (!EMAIL_RE.test(v)) return { ok: false, raw };
  return { ok: true, value: v, raw };
}

export function toEmail(input: unknown): string | null {
  const r = normaliseEmail(input);
  return r.ok ? r.value! : null;
}
