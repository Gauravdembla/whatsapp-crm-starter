import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from 'vitest';
import { generateKeyPairSync, createPublicKey } from 'node:crypto';
import { jwtVerify, importSPKI } from 'jose';
import { makeApp, truncateAll } from './helpers.js';
import { loginAs, bearer, fakeFetch, restoreFetch, json } from './platform-helpers.js';
import { GOOGLE_TOKEN_URL, SHEETS_API, getGoogleSheetsClient } from '../src/lib/google-sheets.js';

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });

describe('settings: google sheets', () => {
  let ctx: Awaited<ReturnType<typeof makeApp>>;
  let admin: string;
  beforeAll(async () => { ctx = await makeApp(); });
  afterAll(async () => { await ctx.close(); });
  beforeEach(async () => { await truncateAll(ctx.pool); admin = await loginAs(ctx.app, 'admin'); });
  afterEach(restoreFetch);

  const put = (payload: Record<string, unknown>, token = admin) => ctx.app.inject({ method: 'PUT', url: '/v1/settings/google-sheets', headers: bearer(token), payload });
  const get = (token = admin) => ctx.app.inject({ method: 'GET', url: '/v1/settings/google-sheets', headers: bearer(token) });

  it('roundtrips config, never returns the private key, keeps it when omitted', async () => {
    expect((await get()).json()).toEqual({ clientEmail: null, spreadsheetId: null, hasPrivateKey: false, updatedAt: null });
    const escaped = privateKey.replace(/\n/g, '\\n');
    const r = await put({ clientEmail: 'svc@proj.iam.gserviceaccount.com', spreadsheetId: 'sheet-1', privateKey: escaped });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ clientEmail: 'svc@proj.iam.gserviceaccount.com', spreadsheetId: 'sheet-1', hasPrivateKey: true });
    expect(JSON.stringify(r.json())).not.toContain('PRIVATE KEY');
    const r2 = await put({ clientEmail: 'svc@proj.iam.gserviceaccount.com', spreadsheetId: 'sheet-2' });
    expect(r2.json()).toMatchObject({ spreadsheetId: 'sheet-2', hasPrivateKey: true });
    expect((await put({ clientEmail: 'x', spreadsheetId: 's' })).statusCode).toBe(400);
    expect((await put({ clientEmail: 'a@b.co', spreadsheetId: 's', privateKey: 'not-a-pem' })).statusCode).toBe(400);
    const mgr = await loginAs(ctx.app, 'manager');
    expect((await get(mgr)).statusCode).toBe(403);
  });

  it('test endpoint exchanges a signed JWT for a token and reads spreadsheet metadata', async () => {
    expect((await ctx.app.inject({ method: 'POST', url: '/v1/settings/google-sheets/test', headers: bearer(admin) })).statusCode).toBe(400);
    await put({ clientEmail: 'svc@proj.iam.gserviceaccount.com', spreadsheetId: 'sheet-1', privateKey });
    const calls = fakeFetch(async (req) => {
      if (req.url === GOOGLE_TOKEN_URL) {
        const params = new URLSearchParams(req.body);
        expect(params.get('grant_type')).toBe('urn:ietf:params:oauth:grant-type:jwt-bearer');
        const { payload } = await jwtVerify(params.get('assertion')!, await importSPKI(createPublicKey(publicKey).export({ type: 'spki', format: 'pem' }) as string, 'RS256'), { audience: GOOGLE_TOKEN_URL, issuer: 'svc@proj.iam.gserviceaccount.com' });
        expect(payload['scope']).toBe('https://www.googleapis.com/auth/spreadsheets');
        return json(200, { access_token: 'tok-123', expires_in: 3600, token_type: 'Bearer' });
      }
      if (req.url.startsWith(`${SHEETS_API}/sheet-1?`)) {
        expect(req.headers['authorization']).toBe('Bearer tok-123');
        return json(200, { spreadsheetId: 'sheet-1', properties: { title: 'Batch Data' }, sheets: [{ properties: { title: 'Sheet1' } }, { properties: { title: 'Batches' } }] });
      }
      if (req.url.includes('/values/') && req.url.includes(':append')) {
        expect(req.method).toBe('POST');
        expect(JSON.parse(req.body).values).toEqual([['a', 1], ['b', 2]]);
        return json(200, { updates: { updatedRows: 2, updatedRange: "'Batches'!A5:B6" } });
      }
      return json(404, {});
    });
    const t = await ctx.app.inject({ method: 'POST', url: '/v1/settings/google-sheets/test', headers: bearer(admin) });
    expect(t.statusCode).toBe(200);
    expect(t.json()).toEqual({ ok: true, spreadsheetId: 'sheet-1', title: 'Batch Data', sheets: ['Sheet1', 'Batches'] });
    expect(calls.map((c) => c.url.split('?')[0])).toEqual([GOOGLE_TOKEN_URL, `${SHEETS_API}/sheet-1`]);

    const client = await getGoogleSheetsClient(ctx.app);
    const a = await client.appendRows('sheet-1', 'Batches', [['a', 1], ['b', 2]]);
    expect(a).toEqual({ updatedRows: 2, updatedRange: "'Batches'!A5:B6" });
    expect(decodeURIComponent(calls.at(-1)!.url)).toContain("/values/'Batches'!A1:append");

    fakeFetch(() => json(401, { error: 'invalid_grant' }));
    const bad = await ctx.app.inject({ method: 'POST', url: '/v1/settings/google-sheets/test', headers: bearer(admin) });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().detail).toContain('HTTP 401');
  });
});
