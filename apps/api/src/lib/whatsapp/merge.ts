export interface MergeContext {
  contact: { name?: string | null; email?: string | null; phone?: string | null; cf?: Record<string, unknown> | null };
  batch?: { label?: string | null } | null;
}

const TOKEN_RE = /\{\{\s*([a-zA-Z_][\w.]*)\s*\}\}/g;
const LEGACY: Record<string, string> = { name: 'contact.name', email: 'contact.email', whatsappMobile: 'contact.phone', phone: 'contact.phone' };

function lookup(path: string, ctx: MergeContext): string {
  const p = LEGACY[path] ?? path;
  if (p === 'contact.name') return ctx.contact.name ?? '';
  if (p === 'contact.email') return ctx.contact.email ?? '';
  if (p === 'contact.phone') return (ctx.contact.phone ?? '').replace(/^\+/, '');
  if (p === 'batch.label') return ctx.batch?.label ?? '';
  if (p.startsWith('contact.cf.')) {
    const v = ctx.contact.cf?.[p.slice('contact.cf.'.length)];
    return v == null ? '' : String(v);
  }
  return '';
}

/**
 * Substitutes merge tokens: {{contact.name}} {{contact.email}} {{contact.phone}} {{contact.cf.<key>}}
 * {{batch.label}} and the legacy {{name}} {{email}} {{whatsappMobile}}. Unknown tokens become empty.
 * Newlines and tabs are collapsed because Meta rejects them inside template parameters.
 */
export function mergeTokens(text: string, ctx: MergeContext): string {
  return text.replace(TOKEN_RE, (_m, path: string) => lookup(path, ctx)).replace(/[\r\n\t]+/g, ' ').replace(/ {2,}/g, ' ').trim();
}

export const hasMergeTokens = (text: string): boolean => new RegExp(TOKEN_RE.source).test(text);
