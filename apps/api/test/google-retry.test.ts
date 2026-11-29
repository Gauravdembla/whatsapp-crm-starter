import { describe, it, expect, afterEach } from 'vitest';
import { generateKeyPairSync } from 'node:crypto';
import { fakeFetch, restoreFetch, json } from './platform-helpers.js';
import { GOOGLE_TOKEN_URL, SHEETS_API, makeGoogleSheetsClient } from '../src/lib/google-sheets.js';

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
const client = () => makeGoogleSheetsClient({ clientEmail: 'crm@test.iam.gserviceaccount.com', spreadsheetId: 'S1' }, privateKey);

describe('Google calls survive a dropped connection (16 Oct 2026)', () => {
  afterEach(restoreFetch);

  it('tries the token exchange again after "fetch failed", and a read too; a write is not repeated', async () => {
    let tokenTries = 0, readTries = 0;
    const calls = fakeFetch((req) => {
      if (req.url === GOOGLE_TOKEN_URL) { tokenTries++; if (tokenTries === 1) throw new TypeError('fetch failed'); return json(200, { access_token: 'tok', expires_in: 3600 }); }
      if (req.method === 'GET') { readTries++; if (readTries === 1) throw new TypeError('fetch failed'); return json(200, { spreadsheetId: 'S1', properties: { title: 'Sheet' }, sheets: [] }); }
      throw new TypeError('fetch failed');
    });
    const c = client();
    expect((await c.getSpreadsheet()).title).toBe('Sheet');
    expect(tokenTries).toBe(2);
    expect(readTries).toBe(2);
    // The token is cached, so a write asks Google once and the dropped connection is reported, not retried.
    const before = calls.length;
    await expect(c.appendRows('S1', 'Tab', [['a']])).rejects.toThrow(/Could not reach Google|fetch failed/);
    expect(calls.length - before).toBe(1);
  }, 20_000);

  it('gives up after three tries and says so plainly; a 403 is not retried at all', async () => {
    let tries = 0;
    fakeFetch((req) => { if (req.url === GOOGLE_TOKEN_URL) { tries++; throw new TypeError('fetch failed'); } return json(200, {}); });
    await expect(client().getAccessToken()).rejects.toThrow('Could not reach Google for the sign-in token (3 tries): fetch failed');
    expect(tries).toBe(3);
    restoreFetch();
    let denied = 0;
    fakeFetch((req) => { if (req.url === GOOGLE_TOKEN_URL) return json(200, { access_token: 'tok' }); denied++; return json(403, { error: { message: 'The caller does not have permission' } }); });
    await expect(client().getSpreadsheet()).rejects.toThrow(/403|permission/);
    expect(denied).toBe(1);
    expect(SHEETS_API).toContain('googleapis');
  }, 20_000);
});
