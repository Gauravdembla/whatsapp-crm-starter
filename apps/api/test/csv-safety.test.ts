import { describe, it, expect } from 'vitest';
import { csvSafe } from '../src/lib/csv.js';

describe('csvSafe', () => {
  it('neutralises spreadsheet formula starters', () => {
    for (const v of ['=1+1', '+1', '-1', '@SUM(A1)', '\tx', '\rx']) expect(csvSafe(v)).toBe(`'${v}`);
  });
  it('neutralises the classic command payload', () => {
    expect(csvSafe('=cmd|\' /C calc\'!A0')).toBe("'=cmd|' /C calc'!A0");
  });
  it('leaves ordinary values untouched', () => {
    expect(csvSafe('Priya Sharma')).toBe('Priya Sharma');
    expect(csvSafe('919876543210')).toBe('919876543210');
    expect(csvSafe('a@b.com')).toBe('a@b.com');
    expect(csvSafe(42)).toBe('42');
  });
  it('renders null and undefined as empty', () => {
    expect(csvSafe(null)).toBe('');
    expect(csvSafe(undefined)).toBe('');
  });
});
