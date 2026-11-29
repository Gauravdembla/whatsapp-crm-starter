import { parsePhoneNumberFromString, type CountryCode } from 'libphonenumber-js/max';

export interface NormalisedPhone {
  e164: string;         // '+919876543210'
  national: string;     // '9876543210'
  country: string;      // 'IN'
  type: string | null;  // 'MOBILE' | 'FIXED_LINE' | 'FIXED_LINE_OR_MOBILE' | ...
  isMobile: boolean;    // true when WhatsApp-capable (MOBILE or FIXED_LINE_OR_MOBILE)
}

export type PhoneFailure = 'empty' | 'unparseable' | 'invalid';

export interface PhoneResult {
  ok: boolean;
  value?: NormalisedPhone;
  reason?: PhoneFailure;
  raw: string;
}

const NON_DIAL = /[\s\-().]/g;

/**
 * Normalise a phone number to E.164. Rules (in order):
 *  1. strip whitespace, dashes, brackets, dots; '00' prefix -> '+'
 *  2. parse with libphonenumber for the default region
 *  3. fall back: 10 digits starting 6-9 -> +91; 12 digits starting 91 -> +; 13 digits '091…' -> drop 0
 * Returns ok=false with a reason when nothing valid can be derived. Never throws.
 */
export function normalisePhone(input: unknown, defaultCountry: CountryCode = 'IN'): PhoneResult {
  const raw = input == null ? '' : String(input);
  let s = raw.trim().replace(NON_DIAL, '');
  if (!s) return { ok: false, reason: 'empty', raw };
  if (s.startsWith('00')) s = '+' + s.slice(2);

  const tryParse = (candidate: string): NormalisedPhone | null => {
    const p = parsePhoneNumberFromString(candidate, defaultCountry);
    if (!p || !p.isValid()) return null;
    const type = p.getType() ?? null;
    return {
      e164: p.number,
      national: p.nationalNumber,
      country: p.country ?? defaultCountry,
      type,
      isMobile: type === 'MOBILE' || type === 'FIXED_LINE_OR_MOBILE',
    };
  };

  let v = tryParse(s);
  if (v) return { ok: true, value: v, raw };

  const digits = s.replace(/\D/g, '');
  if (!digits) return { ok: false, reason: 'unparseable', raw };

  if (defaultCountry === 'IN') {
    if (digits.length === 10 && /^[6-9]/.test(digits)) v = tryParse('+91' + digits);
    else if (digits.length === 12 && digits.startsWith('91')) v = tryParse('+' + digits);
    else if (digits.length === 13 && digits.startsWith('091')) v = tryParse('+' + digits.slice(1));
    else if (digits.length === 11 && digits.startsWith('0')) v = tryParse('+91' + digits.slice(1));
  }
  if (v) return { ok: true, value: v, raw };
  return { ok: false, reason: 'invalid', raw };
}

/** Convenience: returns E.164 or null. */
export function toE164(input: unknown, defaultCountry: CountryCode = 'IN'): string | null {
  const r = normalisePhone(input, defaultCountry);
  return r.ok ? r.value!.e164 : null;
}

/** Legacy display form used by the old CRM and Google Sheets exports: digits only, no '+'. */
export function toLegacyDigits(e164: string): string {
  return e164.replace(/^\+/, '');
}
