/**
 * Spreadsheet formula injection guard.
 *
 * Excel, Google Sheets and LibreOffice execute a cell whose text begins with `=`, `+`, `-`, `@`,
 * tab or carriage return. Contact data is attacker-influenced (web forms, imports, a legacy CRM),
 * so every exported value passes through here. Prefixing with an apostrophe makes the spreadsheet
 * treat the value as literal text; the apostrophe itself is not part of the stored data.
 */
const RISKY = /^[=+\-@\t\r]/;

export function csvSafe(value: unknown): string {
  if (value == null) return '';
  const s = String(value);
  return RISKY.test(s) ? `'${s}` : s;
}
