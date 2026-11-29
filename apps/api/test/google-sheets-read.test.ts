import { describe, it, expect, afterEach } from 'vitest';
import { generateKeyPairSync } from 'node:crypto';
import { GOOGLE_TOKEN_URL, SHEETS_API, makeGoogleSheetsClient } from '../src/lib/google-sheets.js';
import { fakeFetch, restoreFetch, json } from './platform-helpers.js';

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
const client = () => makeGoogleSheetsClient({ clientEmail: 'svc@proj.iam.gserviceaccount.com', spreadsheetId: 'book' }, privateKey);

describe('reading a tab Google is slow to compute', () => {
  afterEach(() => restoreFetch());

  it('falls back to the cells as entered, 20,000 rows at a time, keeping row positions and blanking formulas', async () => {
    const slices: string[] = [];
    fakeFetch((req) => {
      const url = decodeURIComponent(req.url);
      if (req.url === GOOGLE_TOKEN_URL) return json(200, { access_token: 't', expires_in: 3600 });
      if (url.includes('valueRenderOption=UNFORMATTED_VALUE')) return json(503, { error: { code: 503, message: 'The service is currently unavailable.' } });
      if (url.startsWith(`${SHEETS_API}/book?fields=sheets`)) return json(200, { sheets: [{ properties: { title: 'Unsubscribers', gridProperties: { rowCount: 25_000 } } }] });
      const m = /'Unsubscribers'!(\d+):(\d+)\?.*valueRenderOption=FORMULA/.exec(url);
      if (m) {
        slices.push(`${m[1]}-${m[2]}`);
        // The first slice: a header, a row, a blank row, then a row whose second cell is a formula.
        if (m[1] === '1') return json(200, { values: [['Mobile', 'Status'], [919876543210, 'stop'], [], ['919876543211', '=IF(A4="","",1)']] });
        return json(200, { values: [['919876543212', 'stop']] });
      }
      return json(404, {});
    });
    const rows = await client().readTab('book', 'Unsubscribers');
    expect(slices).toEqual(['1-20000', '20001-25000']);
    expect(rows[0]).toEqual(['Mobile', 'Status']);
    expect(rows[1]).toEqual(['919876543210', 'stop']);
    expect(rows[2]).toEqual([]);
    expect(rows[3]).toEqual(['919876543211', '']);
    // Row 20,001 of the sheet stays at index 20,000, and trailing empty rows are dropped.
    expect(rows[20_000]).toEqual(['919876543212', 'stop']);
    expect(rows).toHaveLength(20_001);
  });

  it('does not fall back when Google says the sheet is not shared', async () => {
    fakeFetch((req) => (req.url === GOOGLE_TOKEN_URL ? json(200, { access_token: 't', expires_in: 3600 }) : json(403, { error: { message: 'denied' } })));
    await expect(client().readTab('book', 'Unsubscribers')).rejects.toMatchObject({ name: 'GoogleSheetsAccessError' });
  });
});
