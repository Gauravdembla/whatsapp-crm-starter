import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from 'vitest';
import { generateKeyPairSync } from 'node:crypto';
import { makeApp, truncateAll } from './helpers.js';
import { loginAs, bearer, fakeFetch, restoreFetch, json } from './platform-helpers.js';
import { q, runJob } from './messaging-helpers.js';
import { GOOGLE_TOKEN_URL } from '../src/lib/google-sheets.js';
import { QUEUES } from '../src/plugins/boss.js';
import { bmCode, sheetExclusion } from '../src/modules/waba-numbers/registry.js';
import { bmDailyCap, poolFromRegistry } from '../src/modules/waba-numbers/state.js';
import { DEFAULT_WABA_SETTINGS } from '../src/modules/waba-numbers/settings.js';

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
const BM11_TOKEN = 'EAAbm11-secret-token';

describe('BM names and exclusions', () => {
  it('reads the BM however the channel name writes it', () => {
    expect(['BM05 | 918123260418', '❌ BM05 | 9180', 'M|B11|10K|G|918123260748', 'B14 | 9188', 'BM 14 | 91', 'BM014 | 91', 'NAP-NS1 | 91', '( R ) BM12 | 91', 'BM 11', 'BNS2|91', 'DNU - B12 | 91'].map(bmCode))
      .toEqual(['BM05', 'BM05', 'BM11', 'BM14', 'BM14', 'BM14', 'NS1', 'BM12', 'BM11', 'NS2', 'BM12']);
    // the owner (7 Oct 2026): BNS1 and NS1 are one BM, so they share one 10K limit.
    expect(['BNS1 | 91', 'BMNS1 | 91', 'BM NS1 | 91', 'NS01 | 91', 'BMVS#1 | 91', 'BVS1|91', 'VS1 | 91', 'BGD | 91', 'BMMNC#2 | 91'].map(bmCode))
      .toEqual(['NS1', 'NS1', 'NS1', 'NS1', 'VS1', 'VS1', 'VS1', 'BGD', 'MNC2']);
  });
  it('never suggests ❌, do-not-use or PENDING numbers; a BM sends 75% of its limit', () => {
    expect(sheetExclusion('❌ BM05 | 91', 'CONNECTED')).toContain('❌');
    expect(sheetExclusion('DNU-BM12 | 91', 'CONNECTED')).toContain('do-not-use');
    expect(sheetExclusion('BM11 | 91', 'PENDING')).toBe('PENDING');
    expect(sheetExclusion('NAP-NS1 | 91', 'CONNECTED')).toBeNull();
    const off = ['BM03', 'BM05', 'BM12', 'BM16', 'IC', 'LEC'];
    expect(sheetExclusion('BM16 | 91', 'CONNECTED', bmCode('BM16 | 91'), off)).toBe('BM16 numbers are not used for campaigns');
    expect(sheetExclusion('IC| BM03 | 918642235378', 'CONNECTED', bmCode('IC| BM03 | 918642235378'), off)).toContain('Inner community');
    expect(sheetExclusion('LEC | 91', 'CONNECTED', bmCode('LEC | 91'), off)).toContain('LEC');
    expect(sheetExclusion('BM11 | 91', 'CONNECTED', 'BM11', off)).toBeNull();
    expect(sheetExclusion('BM11 | 91', 'CONNECTED', 'BM11', off, 'wa.cloud')).toContain('Wa.Cloud');
    expect([bmDailyCap('10K'), bmDailyCap('2K'), bmDailyCap('UNLIMITED')]).toEqual([7500, 1500, null]);
    // A blocked BM is applied when the pool is read, before the half-hourly refresh rewrites the stored reason (VS1, 15 Oct 2026, lifted on 20 Oct, out again from 13 Nov; BM11 banned on 29 Oct, back on 3 Nov for GREEN numbers only).
    expect(DEFAULT_WABA_SETTINGS.excludedBms).toEqual(expect.arrayContaining(['BM01', 'LEC', 'BGD', 'BM15', 'VS1']));
    expect(DEFAULT_WABA_SETTINGS.excludedBms).not.toContain('BM11');
    const row = { number: '919999999999', bm: 'BVS1', platform: 'wa.team', sheet_quality: 'GREEN', sheet_limit: '10K', sheet_status: 'CONNECTED', live_quality: null, live_status: null, live_bm_limit: null, excluded_reason: null, live_checked_at: null };
    expect(poolFromRegistry([row], ['VS1'])[0]!.excludedReason).toBe('VS1 numbers are not used for campaigns');
    expect(poolFromRegistry([row], DEFAULT_WABA_SETTINGS.excludedBms)[0]!.excludedReason).toBe('VS1 numbers are not used for campaigns');
    expect(poolFromRegistry([{ ...row, bm: 'B11' }], ['BM11'])[0]!.excludedReason).toBe('BM11 numbers are not used for campaigns');
    expect(poolFromRegistry([{ ...row, bm: 'B11' }], DEFAULT_WABA_SETTINGS.excludedBms)[0]!.excludedReason).toBeNull();
    expect(poolFromRegistry([{ ...row, bm: 'B14' }], DEFAULT_WABA_SETTINGS.excludedBms)[0]!.excludedReason).toBeNull();
  });
});

describe('WABA numbers from the sheet and Meta', () => {
  let ctx: Awaited<ReturnType<typeof makeApp>>;
  let admin: string;
  let metaCalls: { url: string; auth: string }[] = [];
  let metaDown = false;
  beforeAll(async () => { ctx = await makeApp(); });
  afterAll(async () => { await ctx.close(); });
  afterEach(restoreFetch);
  beforeEach(async () => {
    await truncateAll(ctx.pool);
    admin = await loginAs(ctx.app, 'admin');
    await ctx.app.inject({ method: 'PUT', url: '/v1/settings/google-sheets', headers: bearer(admin), payload: { clientEmail: 'svc@proj.iam.gserviceaccount.com', spreadsheetId: 'x', privateKey } });
    metaCalls = []; metaDown = false;
    const teamHeader = ['S.No', 'WABA No.', 'Channel Name', 'Messaging Limit', 'Quality Score', 'Flag Status', 'Channel ID', 'WABA ID', 'Phone Number ID', 'Access Token'];
    const team = [
      ['1', '918123260748', 'M|B11|10K|G|918123260748', '100K', 'GREEN', 'CONNECTED', 'c1', 'waba-a', 'p1', 'wa-team-key-1'],
      ['2', '918905342207', 'BM11 | 918905342207', '100K', 'GREEN', 'CONNECTED', 'c2', 'waba-b', 'p2', 'wa-team-key-2'],
      ['3', '918116154419', 'BM29 | 918116154419', '10K', 'RED', 'CONNECTED', 'c3', 'waba-c', 'p3', 'wa-team-key-3'],
      ['4', '918123260412', '❌ BM14 | 918123260412', 'UNLIMITED', 'GREEN', 'CONNECTED', 'c4', 'waba-d', 'p4', 'wa-team-key-4'],
      ['5', '918053388522', 'BM14 | 918053388522', '100K', 'N/A', 'PENDING', 'c5', 'waba-e', 'p5', 'wa-team-key-5'],
    ];
    fakeFetch((req) => {
      if (req.url === GOOGLE_TOKEN_URL) return json(200, { access_token: 't', expires_in: 3600 });
      if (req.url.startsWith('https://graph.facebook.com/')) {
        metaCalls.push({ url: req.url, auth: req.headers.authorization ?? '' });
        if (metaDown) return json(500, { error: { message: 'Service temporarily unavailable' } });
        const waba = req.url.split('/')[4];
        const data = waba === 'waba-a' ? [{ display_phone_number: '+91 81232 60748', quality_rating: 'RED', status: 'CONNECTED', whatsapp_business_manager_messaging_limit: 'TIER_100K', name_status: 'APPROVED' }]
          : [{ display_phone_number: '+91 89053 42207', quality_rating: 'GREEN', status: 'FLAGGED', whatsapp_business_manager_messaging_limit: 'TIER_100K' }];
        return json(200, { data });
      }
      const url = decodeURIComponent(req.url);
      const ranges = [...url.matchAll(/ranges=([^&]+)/g)].map((m) => m[1]!);
      const answer = (r: string) => {
        if (r.includes("'Wa.Team ( V2 ) WABA'!1:1")) return [teamHeader];
        if (r.includes("'Wa.Cloud WABA'!1:1")) return [['S.No', 'WABA No.', 'WABA ID', 'Phone Number ID', 'Access Token', 'Messaging Limit', 'Quality Score', 'Connection Status', 'BM Name']];
        if (r.includes("'Wa.Cloud WABA'")) { const c = r.split('!')[1]!.charAt(0); return [[{ B: '919703681453', C: 'waba-z', D: 'pz', F: '100K', G: 'GREEN', H: 'CONNECTED', I: 'BM03' }[c] ?? '']]; }
        if (r.includes("'BM Access tokens'")) return [['BM 11', BM11_TOKEN], ['BM 30', 'EAAbm30']];
        if (r.includes("'Wa.Team ( V2 ) WABA'")) { const i = r.split('!')[1]!.charCodeAt(0) - 65; return team.map((row) => [row[i]]); }
        return [];
      };
      return json(200, { valueRanges: ranges.map((r) => ({ values: answer(r) })) });
    });
  });

  it('asks Meta only for BMs with a token, keeps the sheet for the rest, never reads or keeps tokens', async () => {
    await runJob(ctx.app, QUEUES.wabaRegistryRefresh, {});
    // BM11's two WABA accounts asked once each, with BM11's Meta token; nothing else was asked.
    expect(metaCalls.map((c) => c.url.split('/')[4]).sort()).toEqual(['waba-a', 'waba-b']);
    expect(metaCalls.every((c) => c.auth === `Bearer ${BM11_TOKEN}`)).toBe(true);
    const list = (await ctx.app.inject({ method: 'GET', url: '/v1/waba-numbers', headers: bearer(admin) })).json();
    const by = new Map(list.data.map((d: { number: string }) => [d.number, d]));
    // BM11 is back (3 Nov 2026): its numbers are in the pool; the planner keeps its RED ones out.
    expect(by.get('+918123260748')).toMatchObject({ bm: 'BM11', quality: 'RED', qualitySource: 'meta', status: 'CONNECTED', bmLimit: '100K', excludedReason: null });
    expect(by.get('+918905342207')).toMatchObject({ quality: 'GREEN', status: 'FLAGGED' });
    expect((by.get('+918905342207') as { excludedReason: string | null }).excludedReason).toBeTruthy();
    expect(by.get('+918116154419')).toMatchObject({ bm: 'BM29', quality: 'RED', qualitySource: 'sheet', bmLimit: '10K' });
    expect(by.get('+918123260412')).toMatchObject({ excludedReason: 'Marked ❌ in the sheet' });
    expect(by.get('+918053388522')).toMatchObject({ excludedReason: 'PENDING' });
    expect(by.get('+919703681453')).toMatchObject({ bm: 'BM03', platform: 'wa.cloud', excludedReason: 'Wa.Cloud number: campaigns use wa.team numbers only' });
    expect(list.bms.find((b: { bm: string }) => b.bm === 'BM29')).toMatchObject({ bmLimit: '10K', dailyCap: 7500 });
    expect(list.lastRun.bms.BM11).toMatchObject({ token: true, live: 2, failed: 0 });
    // The wa.team keys column is never read, and no token is stored or returned.
    const stored = JSON.stringify(await q(ctx.app, 'select * from waba_numbers')) + JSON.stringify(await q(ctx.app, 'select config from integration_settings'));
    expect(stored).not.toContain('wa-team-key');
    expect(stored).not.toContain(BM11_TOKEN);
    expect(JSON.stringify(list)).not.toContain(BM11_TOKEN);
  });

  it('shows a Meta failure against the BM and keeps the sheet values; agents cannot see numbers', async () => {
    metaDown = true;
    await runJob(ctx.app, QUEUES.wabaRegistryRefresh, {});
    const list = (await ctx.app.inject({ method: 'GET', url: '/v1/waba-numbers?bm=BM11', headers: bearer(admin) })).json();
    expect(list.lastRun.bms.BM11).toMatchObject({ live: 0, failed: 2 });
    expect(list.lastRun.errors[0]).toContain('Service temporarily unavailable');
    expect(list.data[0]).toMatchObject({ qualitySource: 'sheet', quality: 'GREEN' });
    expect(list.data[0].liveError).toContain('Meta HTTP 500');
    const agent = await loginAs(ctx.app, 'agent');
    expect((await ctx.app.inject({ method: 'GET', url: '/v1/waba-numbers', headers: bearer(agent) })).statusCode).toBe(403);
    expect((await ctx.app.inject({ method: 'POST', url: '/v1/waba-numbers/refresh', headers: bearer(admin) })).statusCode).toBe(202);
  });
});
