import type { FastifyInstance } from 'fastify';
import { eq } from 'drizzle-orm';
import { SignJWT, importPKCS8 } from 'jose';
import { integrationSettings } from '@aoe/db';
import { badRequest } from './errors.js';
import { getFetch, truncate } from './http.js';

export const GOOGLE_SHEETS_KEY = 'google_sheets';
export const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
export const SHEETS_API = 'https://sheets.googleapis.com/v4/spreadsheets';
const SCOPE = 'https://www.googleapis.com/auth/spreadsheets';

export interface GoogleSheetsConfig { clientEmail: string; spreadsheetId: string }
export interface SheetTab { title: string; rowCount: number; sheetId?: number; index?: number }
export interface SpreadsheetInfo { spreadsheetId: string; title: string; sheets: string[]; tabs: SheetTab[] }

/** Google said no (403) or the sheet does not exist / is not shared (404): the fix is sharing, not retrying. */
export class GoogleSheetsAccessError extends Error {
  constructor(public readonly status: number, message: string) { super(message); this.name = 'GoogleSheetsAccessError'; }
}
export interface GoogleSheetsClient {
  config: GoogleSheetsConfig;
  getAccessToken(): Promise<string>;
  getSpreadsheet(spreadsheetId?: string): Promise<SpreadsheetInfo>;
  appendRows(spreadsheetId: string, tab: string, rows: (string | number | null)[][]): Promise<{ updatedRows: number; updatedRange: string | null }>;
  /** Every value in one tab, as rows of strings. Trailing empty cells are not padded by the API. */
  readTab(spreadsheetId: string, tab: string): Promise<string[][]>;
  /** Adds the tab when the spreadsheet does not have it yet; true when it was just created (so it is empty). */
  ensureSheet(spreadsheetId: string, tab: string, knownTabs?: string[]): Promise<boolean>;
  /** One cell, so a tab's header can be checked without reading the tab. */
  readCell(spreadsheetId: string, tab: string, cell: string): Promise<string | null>;
  /** Copies a tab (formulas, formatting and all) under a new name, placed at `index`, with at least `minRows` rows. */
  copyTab(spreadsheetId: string, source: SheetTab, newTab: string, index: number, minRows: number): Promise<void>;
  /** Grows a tab to at least `minRows` rows. */
  ensureRows(spreadsheetId: string, tab: SheetTab, minRows: number): Promise<void>;
  /** Rows used in one column (as entered, so formulas are not computed). */
  columnLength(spreadsheetId: string, tab: string, column: string): Promise<number>;
  /** Writes values (RAW) from column A of `startRow` down, touching no other columns. */
  writeRows(spreadsheetId: string, tab: string, startRow: number, rows: (string | number | null)[][]): Promise<void>;
}

/** Normalises a private key pasted from a service-account JSON (escaped newlines, CRLF). */
export const normalisePrivateKey = (k: string): string => k.replace(/\\n/g, '\n').replace(/\r\n/g, '\n').trim() + '\n';

export async function loadGoogleSheetsSettings(app: FastifyInstance): Promise<{ config: Partial<GoogleSheetsConfig>; privateKey: string | null; updatedAt: Date | null }> {
  const [row] = await app.db.select().from(integrationSettings).where(eq(integrationSettings.key, GOOGLE_SHEETS_KEY)).limit(1);
  if (!row) return { config: {}, privateKey: null, updatedAt: null };
  return { config: row.config as Partial<GoogleSheetsConfig>, privateKey: row.secretEnc ? app.cipher.decrypt(row.secretEnc) : null, updatedAt: row.updatedAt };
}

async function googleError(res: Response, what: string): Promise<Error> {
  const text = truncate(await res.text().catch(() => ''), 500);
  const message = `Google ${what} failed: HTTP ${res.status} ${text}`;
  return res.status === 403 || res.status === 404 ? new GoogleSheetsAccessError(res.status, message) : new Error(message);
}

/** Reading a whole 100k-row tab can take a while; everything else answers quickly. */
const READ_TIMEOUT_MS = 120_000;
/** Rows per request when a tab is read "as entered" in slices, and how long each slice may take. */
const SLICE_ROWS = 20_000;
const SLICE_TIMEOUT_MS = 90_000;

/**
 * Google timed out or answered 5xx. Seen on 2 Oct 2026 on a file whose formulas (IMPORTRANGE over 1 lakh
 * rows) kept it recalculating: computed reads hung while reads of the cells as entered took under a second.
 */
export const isSlowSheetError = (e: unknown): boolean =>
  e instanceof Error && (e.name === 'TimeoutError' || e.name === 'AbortError' || /HTTP 5\d\d/.test(e.message));

const cellText = (cell: unknown): string => (cell === null || cell === undefined ? '' : String(cell));

/** The connection to Google dropped or timed out before an answer (16 Oct 2026: five "fetch failed" in 80 minutes, every one at the token exchange). */
const isDroppedConnection = (e: unknown): e is TypeError => e instanceof TypeError && e.message.startsWith('fetch failed');
export const isTransientGoogleError = (e: unknown): boolean =>
  isDroppedConnection(e) || (e instanceof Error && (e.name === 'TimeoutError' || e.name === 'AbortError' || /HTTP 5\d\d/.test(e.message)));
const RETRY_WAITS_MS = [1_000, 3_000];

/** Runs `fn` again after a short wait when Google could not be reached; anything else is thrown as it came. */
async function withGoogleRetry<T>(fn: () => Promise<T>, what: string): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try { return await fn(); }
    catch (e) {
      const wait = RETRY_WAITS_MS[attempt];
      if (wait === undefined || !isTransientGoogleError(e)) {
        if (isDroppedConnection(e)) throw new Error(`Could not reach Google for ${what} (${attempt + 1} ${attempt ? 'tries' : 'try'}): ${e.message}`);
        throw e;
      }
      await new Promise((r) => setTimeout(r, wait));
    }
  }
}

export function makeGoogleSheetsClient(config: GoogleSheetsConfig, privateKey: string): GoogleSheetsClient {
  let cached: { token: string; expiresAt: number } | null = null;

  async function getAccessToken(): Promise<string> {
    if (cached && cached.expiresAt > Date.now() + 60_000) return cached.token;
    const key = await importPKCS8(privateKey, 'RS256').catch(() => { throw new Error('Invalid service-account private key'); });
    const assertion = await new SignJWT({ scope: SCOPE }).setProtectedHeader({ alg: 'RS256', typ: 'JWT' })
      .setIssuer(config.clientEmail).setSubject(config.clientEmail).setAudience(GOOGLE_TOKEN_URL).setIssuedAt().setExpirationTime('1h').sign(key);
    const body = new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion });
    const json = await withGoogleRetry(async () => {
      const res = await getFetch()(GOOGLE_TOKEN_URL, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: body.toString(), signal: AbortSignal.timeout(15_000) });
      if (!res.ok) throw await googleError(res, 'token exchange');
      return res.json() as Promise<{ access_token: string; expires_in?: number }>;
    }, 'the sign-in token');
    cached = { token: json.access_token, expiresAt: Date.now() + (json.expires_in ?? 3600) * 1000 };
    return cached.token;
  }

  /** Reads are tried again after a dropped connection; a write is not, since Google may have applied it. */
  async function authed(url: string, init: RequestInit, what: string, timeoutMs = 30_000): Promise<unknown> {
    const once = async () => {
      const token = await getAccessToken();
      const res = await getFetch()(url, { ...init, headers: { ...(init.headers as Record<string, string> | undefined), authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(timeoutMs) });
      if (!res.ok) throw await googleError(res, what);
      return res.json();
    };
    return (init.method ?? 'GET') === 'GET' ? withGoogleRetry(once, what) : once();
  }

  const batchUpdate = (spreadsheetId: string, requests: unknown[], what: string) =>
    authed(`${SHEETS_API}/${encodeURIComponent(spreadsheetId)}:batchUpdate`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ requests }) }, what);

  /**
   * The fallback read: the cells as typed, 20,000 rows per request, each retried. A formula cell has no
   * value in this mode, so it is read as empty; the tabs the CRM imports hold typed values.
   */
  async function readTabAsEntered(spreadsheetId: string, tab: string): Promise<string[][]> {
    const meta = await authed(`${SHEETS_API}/${encodeURIComponent(spreadsheetId)}?fields=sheets.properties(title,gridProperties.rowCount)`, { method: 'GET' }, 'spreadsheet fetch') as
      { sheets?: { properties?: { title?: string; gridProperties?: { rowCount?: number } } }[] };
    const rowCount = meta.sheets?.find((x) => x.properties?.title === tab)?.properties?.gridProperties?.rowCount ?? 0;
    const quoted = `'${tab.replace(/'/g, "''")}'`;
    const out: string[][] = [];
    for (let from = 1; from <= rowCount; from += SLICE_ROWS) {
      const to = Math.min(rowCount, from + SLICE_ROWS - 1);
      const url = `${SHEETS_API}/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(`${quoted}!${from}:${to}`)}?majorDimension=ROWS&valueRenderOption=FORMULA`;
      let got: { values?: unknown[][] } | null = null;
      for (let attempt = 1; !got; attempt++) {
        try { got = await authed(url, { method: 'GET' }, `read tab ${tab} rows ${from}-${to}`, SLICE_TIMEOUT_MS) as { values?: unknown[][] }; }
        catch (e) { if (attempt >= 3 || !isSlowSheetError(e)) throw e; await new Promise((r) => setTimeout(r, 3_000 * attempt)); }
      }
      const rows = got.values ?? [];
      // A slice may end early when its last rows are empty; keep row numbers aligned with the sheet.
      for (let i = 0; i < to - from + 1; i++) out.push((rows[i] ?? []).map((c) => { const t = cellText(c); return t.startsWith('=') ? '' : t; }));
    }
    while (out.length && out[out.length - 1]!.every((c) => c === '')) out.pop();
    return out;
  }

  return {
    config, getAccessToken,
    async getSpreadsheet(spreadsheetId = config.spreadsheetId) {
      const j = await authed(`${SHEETS_API}/${encodeURIComponent(spreadsheetId)}?fields=spreadsheetId,properties.title,sheets.properties(sheetId,index,title,gridProperties.rowCount)`, { method: 'GET' }, 'spreadsheet fetch') as
        { spreadsheetId: string; properties?: { title?: string }; sheets?: { properties?: { sheetId?: number; index?: number; title?: string; gridProperties?: { rowCount?: number } } }[] };
      const tabs = (j.sheets ?? []).filter((s) => s.properties?.title).map((s) => ({
        title: s.properties!.title!, rowCount: s.properties?.gridProperties?.rowCount ?? 0, sheetId: s.properties?.sheetId ?? 0, index: s.properties?.index ?? 0,
      }));
      return { spreadsheetId: j.spreadsheetId, title: j.properties?.title ?? '', sheets: tabs.map((t) => t.title), tabs };
    },
    async readTab(spreadsheetId, tab) {
      const range = encodeURIComponent(`'${tab.replace(/'/g, "''")}'`);
      try {
        const j = await authed(`${SHEETS_API}/${encodeURIComponent(spreadsheetId)}/values/${range}?majorDimension=ROWS&valueRenderOption=UNFORMATTED_VALUE&dateTimeRenderOption=FORMATTED_STRING`,
          { method: 'GET' }, `read tab ${tab}`, READ_TIMEOUT_MS) as { values?: unknown[][] };
        return (j.values ?? []).map((row) => row.map(cellText));
      } catch (e) {
        if (!isSlowSheetError(e)) throw e;
        return readTabAsEntered(spreadsheetId, tab);
      }
    },
    async appendRows(spreadsheetId, tab, rows) {
      if (!rows.length) return { updatedRows: 0, updatedRange: null };
      const range = encodeURIComponent(`'${tab.replace(/'/g, "''")}'!A1`);
      const j = await authed(`${SHEETS_API}/${encodeURIComponent(spreadsheetId)}/values/${range}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`,
        { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ majorDimension: 'ROWS', values: rows }) }, 'append') as
        { updates?: { updatedRows?: number; updatedRange?: string } };
      return { updatedRows: j.updates?.updatedRows ?? rows.length, updatedRange: j.updates?.updatedRange ?? null };
    },
    async ensureSheet(spreadsheetId, tab, knownTabs) {
      if ((knownTabs ?? (await this.getSpreadsheet(spreadsheetId)).sheets).includes(tab)) return false;
      await authed(`${SHEETS_API}/${encodeURIComponent(spreadsheetId)}:batchUpdate`,
        { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ requests: [{ addSheet: { properties: { title: tab, gridProperties: { columnCount: 3 } } } }] }) }, 'add sheet');
      return true;
    },
    async copyTab(spreadsheetId, source, newTab, index, minRows) {
      const j = await batchUpdate(spreadsheetId, [{ duplicateSheet: { sourceSheetId: source.sheetId ?? 0, insertSheetIndex: index, newSheetName: newTab } }], 'copy tab') as
        { replies?: { duplicateSheet?: { properties?: { sheetId?: number } } }[] };
      const sheetId = j.replies?.[0]?.duplicateSheet?.properties?.sheetId;
      if (sheetId === undefined) throw new Error(`Google copy tab failed: no sheet id returned for ${newTab}`);
      await this.ensureRows(spreadsheetId, { title: newTab, sheetId, rowCount: source.rowCount }, minRows);
    },
    async ensureRows(spreadsheetId, tab, minRows) {
      if (tab.rowCount >= minRows) return;
      await batchUpdate(spreadsheetId, [{ appendDimension: { sheetId: tab.sheetId ?? 0, dimension: 'ROWS', length: minRows - tab.rowCount } }], 'add rows');
    },
    async columnLength(spreadsheetId, tab, column) {
      const range = encodeURIComponent(`'${tab.replace(/'/g, "''")}'!${column}:${column}`);
      const j = await authed(`${SHEETS_API}/${encodeURIComponent(spreadsheetId)}/values/${range}?valueRenderOption=FORMULA`, { method: 'GET' }, `read ${tab}!${column}`, READ_TIMEOUT_MS) as { values?: unknown[][] };
      return (j.values ?? []).length;
    },
    async writeRows(spreadsheetId, tab, startRow, rows) {
      if (!rows.length) return;
      const range = encodeURIComponent(`'${tab.replace(/'/g, "''")}'!A${startRow}`);
      await authed(`${SHEETS_API}/${encodeURIComponent(spreadsheetId)}/values/${range}?valueInputOption=RAW`,
        { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ majorDimension: 'ROWS', values: rows }) }, `write ${tab}`);
    },
    async readCell(spreadsheetId, tab, cell) {
      const range = encodeURIComponent(`'${tab.replace(/'/g, "''")}'!${cell}`);
      const j = await authed(`${SHEETS_API}/${encodeURIComponent(spreadsheetId)}/values/${range}?valueRenderOption=UNFORMATTED_VALUE`, { method: 'GET' }, `read ${tab}!${cell}`) as { values?: unknown[][] };
      const v = j.values?.[0]?.[0];
      return v === null || v === undefined ? null : String(v);
    },
  };
}

/** Client built from the stored `google_sheets` integration settings; throws 400 when not configured. */
export async function getGoogleSheetsClient(app: FastifyInstance): Promise<GoogleSheetsClient> {
  const s = await loadGoogleSheetsSettings(app);
  if (!s.config.clientEmail || !s.config.spreadsheetId || !s.privateKey) throw badRequest('Google Sheets integration is not configured');
  return makeGoogleSheetsClient({ clientEmail: s.config.clientEmail, spreadsheetId: s.config.spreadsheetId }, s.privateKey);
}
