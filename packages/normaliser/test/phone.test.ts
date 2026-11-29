import { describe, it, expect } from 'vitest';
import { normalisePhone, toE164, toLegacyDigits, normaliseEmail, slugKey } from '../src/index.js';

describe('normalisePhone (IN default)', () => {
  const ok = (input: string, e164: string) => {
    const r = normalisePhone(input);
    expect(r.ok, `${input} -> ${JSON.stringify(r)}`).toBe(true);
    expect(r.value!.e164).toBe(e164);
  };
  it('accepts the legacy 12-digit 91 form', () => ok('919876543210', '+919876543210'));
  it('accepts 10-digit national', () => ok('9876543210', '+919876543210'));
  it('accepts +91 and 0091', () => { ok('+91 98765 43210', '+919876543210'); ok('0091-9876543210', '+919876543210'); });
  it('accepts leading zero trunk prefix', () => ok('09876543210', '+919876543210'));
  it('accepts 091 prefix', () => ok('0919876543210', '+919876543210'));
  it('accepts non-Indian E.164', () => ok('+14155552671', '+14155552671'));
  it('rejects empty', () => expect(normalisePhone('').reason).toBe('empty'));
  it('rejects short garbage', () => expect(normalisePhone('12345').ok).toBe(false));
  it('flags Indian fixed-line numbers as non-mobile', () => { const r = normalisePhone('1234567890'); expect(r.ok).toBe(true); expect(r.value!.isMobile).toBe(false); });
  it('flags Indian mobiles as mobile', () => expect(normalisePhone('9876543210').value!.isMobile).toBe(true));
  it('never throws on non-strings', () => { expect(normalisePhone(null).ok).toBe(false); expect(normalisePhone(9876543210).ok).toBe(true); });
  it('national and legacy digits', () => {
    const r = normalisePhone('919876543210');
    expect(r.value!.national).toBe('9876543210');
    expect(toLegacyDigits(r.value!.e164)).toBe('919876543210');
    expect(toE164('bad')).toBeNull();
  });
});

describe('normaliseEmail', () => {
  it('lowercases and trims', () => expect(normaliseEmail('  Foo@Example.COM ').value).toBe('foo@example.com'));
  it('rejects invalid', () => { expect(normaliseEmail('nope').ok).toBe(false); expect(normaliseEmail('').ok).toBe(false); });
});

describe('slugKey', () => {
  it('maps labels to snake_case', () => {
    expect(slugKey('Lead Source')).toBe('lead_source');
    expect(slugKey('WA Group Joining link')).toBe('wa_group_joining_link');
    expect(slugKey('Acme 3 Hours Workshop Invites')).toBe('acme_3_hours_workshop_invites');
    expect(slugKey('UTM-Source ')).toBe('utm_source');
  });
});
