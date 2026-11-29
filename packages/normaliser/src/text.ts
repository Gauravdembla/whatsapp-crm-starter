/** Collapse whitespace, trim; returns null for empty. */
export function cleanText(input: unknown): string | null {
  if (input == null) return null;
  const s = String(input).replace(/\s+/g, ' ').trim();
  return s.length ? s : null;
}

/** snake_case key for custom-field labels: 'Lead Source' -> 'lead_source'. */
export function slugKey(label: string): string {
  return label
    .normalize('NFKD')
    .replace(/[^\w\s-]/g, '')
    .trim()
    .replace(/[\s-]+/g, '_')
    .toLowerCase()
    .replace(/^_+|_+$/g, '') || 'field';
}
