import type { FastifyInstance } from 'fastify';
import { getGoogleSheetsClient, type GoogleSheetsClient, type SheetTab } from '../../lib/google-sheets.js';

/** Google's `values:append` copes with large bodies but 50k rows keeps each request well under the API's payload limit. */
export const SHEET_APPEND_CHUNK = 50_000;
/**
 * the owner's rule (4 Oct 2026): a new tab in a file that has a "Temp" tab is a copy of Temp, with Campaign Batch ID,
 * Name and Mobile written into A, B and C below Temp's header; Temp's formula columns are left as they are.
 */
export const TEMPLATE_TAB = 'temp';

export interface SheetWriter {
  /**
   * Appends rows to the tab (created when missing); falls back to the configured spreadsheet when
   * `spreadsheetId` is null. `header` is written only when the tab has no header yet, so two runs
   * landing in one tab do not put a second header row between them.
   */
  appendRows(spreadsheetId: string | null, tab: string, rows: string[][], header?: string[]): Promise<{ spreadsheetId: string; url: string; rows: number }>;
}

export function googleSheetWriter(client: GoogleSheetsClient): SheetWriter {
  return {
    async appendRows(spreadsheetId, tab, rows, header) {
      const id = spreadsheetId || client.config.spreadsheetId;
      const url = `https://docs.google.com/spreadsheets/d/${id}`;
      const info = await client.getSpreadsheet(id);
      const template = info.tabs.find((t) => t.title.trim().toLowerCase() === TEMPLATE_TAB);
      if (template) {
        await writeBelowTemplate(client, id, info.tabs, template, tab, rows);
        return { spreadsheetId: id, url, rows: rows.length };
      }
      const created = await client.ensureSheet(id, tab, info.sheets);
      const needsHeader = !!header && (created || (await client.readCell(id, tab, 'A1')) === null);
      const all = needsHeader ? [header!, ...rows] : rows;
      for (let i = 0; i < all.length; i += SHEET_APPEND_CHUNK) await client.appendRows(id, tab, all.slice(i, i + SHEET_APPEND_CHUNK));
      return { spreadsheetId: id, url, rows: rows.length };
    },
  };
}

/** New tab: a copy of Temp next to it, rows from A2. Existing tab: rows after the last filled cell in column A. */
async function writeBelowTemplate(client: GoogleSheetsClient, id: string, tabs: SheetTab[], template: SheetTab, tab: string, rows: string[][]) {
  const existing = tabs.find((t) => t.title === tab);
  let start = 2;
  if (existing) {
    start = Math.max(2, (await client.columnLength(id, tab, 'A')) + 1);
    await client.ensureRows(id, existing, start - 1 + rows.length);
  } else {
    await client.copyTab(id, template, tab, (template.index ?? 0) + 1, 1 + rows.length);
  }
  for (let i = 0; i < rows.length; i += SHEET_APPEND_CHUNK) await client.writeRows(id, tab, start + i, rows.slice(i, i + SHEET_APPEND_CHUNK));
}

let override: SheetWriter | null = null;
/** Test hook: inject a fake writer (null restores the Google-backed one). */
export const setSheetWriter = (w: SheetWriter | null) => { override = w; };
export async function getSheetWriter(app: FastifyInstance): Promise<SheetWriter> {
  return override ?? googleSheetWriter(await getGoogleSheetsClient(app));
}
