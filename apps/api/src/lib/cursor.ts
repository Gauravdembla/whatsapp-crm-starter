import { badRequest } from './errors.js';
/** Opaque keyset cursor: base64url(JSON). */
export function encodeCursor(v: Record<string, unknown>): string {
  return Buffer.from(JSON.stringify(v), 'utf8').toString('base64url');
}
export function decodeCursor<T extends Record<string, unknown>>(s: string | undefined | null): T | null {
  if (!s) return null;
  try { return JSON.parse(Buffer.from(s, 'base64url').toString('utf8')) as T; }
  catch { throw badRequest('Invalid cursor'); }
}
