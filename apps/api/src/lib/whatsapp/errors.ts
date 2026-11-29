import type { ProviderError } from './types.js';

export type SendErrorAction =
  | { kind: 'rate_limited' }
  | { kind: 'connection_error'; reason: string }
  | { kind: 'template_error'; reason: string }
  | { kind: 'connection_pause'; minutes: number; reason: string }
  | { kind: 'transient' }
  | { kind: 'failed' };

const RATE_LIMIT_CODES = new Set([4, 80007, 130429, 131056]);
const AUTH_CODES = new Set([190, 10, 200]);
const TEMPLATE_CODES = new Set([132001, 132012, 132015, 132016, 132068, 132069]);

/**
 * Maps a Meta error to what the pump should do with the recipient and connection:
 *  429/130429/131056 → back off and retry in place; 190/10 → connection error (pause its campaigns);
 *  132001/132012/132015 → pause the campaign; 131048 → pause connection 1 h; other 4xx → failed;
 *  network/5xx → transient (queued again while attempts < 4).
 */
export function classifySendError(e: ProviderError): SendErrorAction {
  if (e.httpStatus === 429 || RATE_LIMIT_CODES.has(e.code)) return { kind: 'rate_limited' };
  if (AUTH_CODES.has(e.code) || e.httpStatus === 401) return { kind: 'connection_error', reason: `${e.code}: ${e.message}` };
  if (TEMPLATE_CODES.has(e.code)) return { kind: 'template_error', reason: `${e.code}: ${e.message}` };
  if (e.code === 131048) return { kind: 'connection_pause', minutes: 60, reason: `${e.code}: ${e.message}` };
  if (e.network || e.httpStatus >= 500 || e.httpStatus === 0) return { kind: 'transient' };
  return { kind: 'failed' };
}
