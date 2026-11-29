import { createWriteStream } from 'node:fs';
import { format } from '@fast-csv/format';
import { badRequest } from '../../lib/errors.js';
import { uniqueHeaders } from '../imports/csv.js';
import { SHEET_ROW_HEADER } from '../imports/schemas.js';

const ID_RE = /^[A-Za-z0-9_-]{20,}$/;

/** The id from a pasted sheet link (`/spreadsheets/d/<id>/…`), or the id itself. */
export function parseSpreadsheetId(input: string): string {
  const s = input.trim();
  const m = /\/spreadsheets\/d\/([A-Za-z0-9_-]+)/.exec(s);
  const id = m?.[1] ?? s;
  if (!ID_RE.test(id)) throw badRequest('That does not look like a Google Sheet link. Copy the link from the browser address bar.');
  return id;
}

const filled = (row: string[]) => row.filter((c) => c.trim() !== '').length;

/** Row 1 unless it is a title or a note (fewer than two filled cells); then the first row with two or more. 1-based. */
export function detectHeaderRow(rows: string[][]): number {
  if (rows.length && filled(rows[0]!) >= 2) return 1;
  const i = rows.findIndex((r) => filled(r) >= 2);
  return i === -1 ? 1 : i + 1;
}

export interface Snapshot { headers: string[]; records: string[][]; fromRow: number; toRow: number; lastDataRow: number }

/**
 * The tab's rows after `fromRow` (1-based sheet rows), padded to the header's width, with the sheet
 * row number as the first column. Trailing empty rows are dropped, so `toRow` is the last row with data.
 */
export function snapshotTab(rows: string[][], headerRow: number, fromRow: number): Snapshot {
  const headerCells = rows[headerRow - 1] ?? [];
  if (!headerCells.length) throw badRequest(`Row ${headerRow} is empty, so it cannot be the header`);
  const headers = [SHEET_ROW_HEADER, ...uniqueHeaders(headerCells)];
  const width = headerCells.length;
  let lastDataRow = headerRow;
  for (let i = rows.length; i > headerRow; i--) { if (filled(rows[i - 1] ?? []) > 0) { lastDataRow = i; break; } }
  const start = Math.max(fromRow, headerRow + 1);
  const records: string[][] = [];
  for (let r = start; r <= lastDataRow; r++) {
    const cells = rows[r - 1] ?? [];
    if (filled(cells) === 0) continue;
    records.push([String(r), ...Array.from({ length: width }, (_, i) => cells[i] ?? '')]);
  }
  return { headers, records, fromRow: start, toRow: lastDataRow, lastDataRow };
}

/** Values are written exactly as the sheet had them: quoted, never altered. */
export function writeCsv(path: string, headers: string[], records: string[][]): Promise<void> {
  return new Promise((resolve, reject) => {
    const out = createWriteStream(path);
    const csv = format({ headers, quoteColumns: true, writeBOM: false });
    csv.pipe(out).on('finish', () => resolve()).on('error', reject);
    csv.on('error', reject);
    for (const r of records) csv.write(r);
    csv.end();
  });
}
