import type { FastifyInstance } from 'fastify';
import { getGoogleSheetsClient, SHEETS_API } from '../../lib/google-sheets.js';
import { getFetch } from '../../lib/http.js';

/**
 * the owner (6 Oct 2026): the plan's numbers go into the batch file's "WABA Using" tab, batch count in column A and
 * number in column B from row 3 (row 2 is the header). Nothing else is touched: columns C onward are formulas
 * that fill themselves from column B, A1 holds the date.
 */
export const WABA_USING_TAB = 'WABA Using';
const FIRST_ROW = 3;

export async function writeWabaUsing(app: FastifyInstance, rows: { number: string; batches: number }[]): Promise<{ written: number; cleared: number }> {
  const client = await getGoogleSheetsClient(app);
  const id = client.config.spreadsheetId;
  const info = await client.getSpreadsheet(id);
  const tab = info.tabs.find((t) => t.title === WABA_USING_TAB);
  if (!tab) throw new Error(`The batch file has no "${WABA_USING_TAB}" tab`);
  // How many rows of the last list are still in A:B, so leftovers are emptied rather than left behind.
  const res = await getFetch()(`${SHEETS_API}/${encodeURIComponent(id)}/values/${encodeURIComponent(`'${WABA_USING_TAB}'!A${FIRST_ROW}:B`)}`,
    { headers: { authorization: `Bearer ${await client.getAccessToken()}` }, signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`Reading "${WABA_USING_TAB}" failed: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
  const old = (((await res.json()) as { values?: unknown[][] }).values ?? []).length;
  await client.ensureRows(id, tab, FIRST_ROW - 1 + rows.length);
  // Numbers, as the team types them, so =SUM(A3:A40) and the lookups on column B keep working.
  const values: (string | number)[][] = rows.map((r) => [r.batches, Number(r.number.replace(/\D/g, ''))]);
  for (let i = rows.length; i < old; i++) values.push(['', '']);
  if (values.length) await client.writeRows(id, WABA_USING_TAB, FIRST_ROW, values);
  return { written: rows.length, cleared: Math.max(0, old - rows.length) };
}
