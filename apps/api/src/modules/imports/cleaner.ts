/**
 * the owner's Data Cleaner rules for a mobile number (30 Sep), in his order:
 * tidy spaces, +, -, brackets and dots (the row is kept); anything else that is not a digit is a
 * special character; a 10-digit number gets 91 in front; it must then be 12 digits; and it must be
 * 91 followed by 6, 7, 8 or 9. Validity is reported separately so the duplicate check can run
 * before it, as it does in his sheet.
 */
export type CleanerPhone =
  | { ok: true; digits: string; e164: string; prefixed: boolean; invalid: boolean }
  | { ok: false; code: 'mobile_special_chars' | 'mobile_length'; message: string };

const TIDY = /[\s+\-().]/g;

export function cleanerPhone(raw: string): CleanerPhone {
  const tidied = raw.replace(TIDY, '');
  if (/[^0-9]/.test(tidied)) return { ok: false, code: 'mobile_special_chars', message: `Mobile "${raw}" has characters other than digits` };
  const prefixed = tidied.length === 10;
  const digits = prefixed ? `91${tidied}` : tidied;
  if (digits.length !== 12) return { ok: false, code: 'mobile_length', message: `Mobile "${raw}" is ${tidied.length} digits, not 10 or 12` };
  return { ok: true, digits, e164: `+${digits}`, prefixed, invalid: !/^91[6-9]/.test(digits) };
}

/** the owner's sheet formula: a name with anything but a–z, A–Z, space or period. */
export const nameHasSpecialChars = (name: string): boolean => /[^a-zA-Z .]/.test(name);
