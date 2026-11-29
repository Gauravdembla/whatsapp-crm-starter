import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { from as copyFrom } from 'pg-copy-streams';
import { sql } from 'drizzle-orm';
import { contacts } from '@aoe/db';
import { makeApp, truncateAll } from './helpers.js';
import { api, seedAuth, seedCustomFields, type Api } from './contacts-helpers.js';
import { newId } from '../src/lib/ids.js';
import { pageQuery } from '../src/modules/contacts/listing.js';
import { searchPredicate } from '../src/modules/contacts/search.js';
import { compileFilter } from '../src/modules/contacts/filter-compiler.js';
import { customFieldRegistry } from '../src/modules/custom-fields/registry.js';
import { buildAudience } from '../src/modules/audience/build.js';
import { audienceDefinition, type AudienceDefinitionInput } from '../src/modules/audience/schemas.js';

/**
 * Perf smoke test: seeds 200k synthetic contacts through COPY and asserts the hot paths stay < 300 ms and use the expected indexes.
 * Opt in with `PERF=1` (takes ~1–2 minutes); skipped otherwise.
 */
const ROWS = Number(process.env.PERF_ROWS ?? 200_000);
const BUDGET_MS = 300;
const SOURCES = ['facebook', 'google', 'instagram', 'youtube', 'referral', 'organic'];
const CITIES = ['Delhi', 'Mumbai', 'Bengaluru', 'Pune', 'Hyderabad', 'Chennai', 'Kolkata', 'Jaipur'];
const FIRST = ['Ravi', 'Priya', 'Amit', 'Sneha', 'Rahul', 'Anjali', 'Vikram', 'Neha', 'Arjun', 'Pooja'];
const LAST = ['Sharma', 'Verma', 'Gupta', 'Singh', 'Patel', 'Reddy', 'Nair', 'Iyer', 'Mehta', 'Joshi'];

const csv = (v: string | null) => (v === null ? '' : `"${v.replace(/"/g, '""')}"`);

function* rows(n: number): Generator<string> {
  const base = Date.UTC(2024, 6, 1);
  for (let i = 0; i < n; i++) {
    const nat = `${6 + (i % 4)}${String(i).padStart(9, '0').split('').reverse().join('')}`;
    const name = `${FIRST[i % FIRST.length]} ${LAST[(i * 7) % LAST.length]}`;
    const email = i % 20 === 0 ? null : `${name.toLowerCase().replace(' ', '.')}${i}@gmail.com`;
    const lifecycle = i % 800 === 0 ? 'customer' : 'lead';
    const exported = i % 20 !== 0;
    const created = new Date(base + Math.floor(i * (700 * 86_400_000 / n))).toISOString();
    const attrs = i % 3 === 0 ? JSON.stringify({ webinar_tag: `21Sep-${i % 50}`, utm_x: 'y' }) : '{}';
    yield [
      newId(), lifecycle, csv(name), csv(email), csv(`+91${nat}`), csv(nat), 'IN', csv(SOURCES[i % SOURCES.length]!), csv(CITIES[i % CITIES.length]!),
      csv(attrs), exported ? '1' : '0', exported ? created : '', exported ? csv(`batch-${i % 77}`) : '', created,
    ].join(',') + '\n';
  }
}

describe.skipIf(!process.env.PERF)('contacts perf (200k rows)', () => {
  let ctx: Awaited<ReturnType<typeof makeApp>>;
  let admin: Api;
  const plans: Record<string, string> = {};

  beforeAll(async () => {
    ctx = await makeApp();
    await truncateAll(ctx.pool);
    const t = await seedAuth(ctx.app);
    await seedCustomFields(ctx.app);
    admin = api(ctx.app, { bearer: t.admin });
    const client = await ctx.pool.connect();
    try {
      const started = Date.now();
      const stream = client.query(copyFrom(`copy contacts (id, lifecycle, name, email, phone_e164, phone_national, phone_country, lead_source, city, attributes, wa_export_count, last_wa_export_at, wa_batch_label, created_at) from stdin with (format csv)`));
      await pipeline(Readable.from(rows(ROWS)), stream);
      await client.query('analyze contacts');
      process.stdout.write(`seeded ${ROWS} contacts in ${Date.now() - started} ms\n`);
    } finally { client.release(); }
  }, 600_000);
  afterAll(async () => {
    process.stdout.write(Object.entries(plans).map(([k, v]) => `${k}: ${v}`).join('\n') + '\n');
    await ctx.pool.query('truncate contacts cascade');
    await ctx.close();
  });

  const timed = async (label: string, fn: () => Promise<unknown>) => {
    await fn();
    const t0 = performance.now();
    await fn();
    const ms = performance.now() - t0;
    process.stdout.write(`${label}: ${ms.toFixed(1)} ms\n`);
    expect(ms, label).toBeLessThan(BUDGET_MS);
  };
  const explain = async (label: string, q: { getSQL(): unknown }) => {
    const r = await ctx.app.db.execute(sql`explain (format json) ${q as never}`);
    const text = JSON.stringify(r.rows[0]);
    plans[label] = (text.match(/"Index Name":"([^"]+)"/g) ?? []).join(' ');
    return text;
  };

  it('list by lifecycle (first page + deep page) uses contacts_list_ix', async () => {
    expect(await explain('list', pageQuery(ctx.app.db, { where: sql`${contacts.lifecycle} = 'lead'`, sort: '-created_at', limit: 50, count: 'none' }))).toContain('contacts_list_ix');
    await timed('GET /contacts?lifecycle=lead', async () => { expect((await admin.get('/v1/contacts?lifecycle=lead&limit=50')).statusCode).toBe(200); });
    const first = (await admin.get('/v1/contacts?lifecycle=lead&limit=50')).json();
    await timed('GET /contacts (cursor)', async () => { expect((await admin.get(`/v1/contacts?lifecycle=lead&limit=50&cursor=${first.pageInfo.nextCursor}`)).statusCode).toBe(200); });
    await timed('GET /contacts?count=estimate', async () => { expect((await admin.get('/v1/contacts?count=estimate&limit=50')).json().pageInfo.count).toBeGreaterThan(ROWS * 0.8); });
  });

  it('search: phone prefix, email prefix, trigram', async () => {
    const one = (await admin.get('/v1/contacts?limit=1')).json().data[0];
    expect(await explain('search-phone', pageQuery(ctx.app.db, { where: searchPredicate(one.phoneNational.slice(0, 6)), sort: '-created_at', limit: 50, count: 'none' }))).toContain('contacts_phone_nat_ix');
    await timed('q=phone prefix', async () => { expect((await admin.get(`/v1/contacts?q=${one.phoneNational.slice(0, 6)}&limit=50`)).json().data.length).toBeGreaterThan(0); });
    if (one.email) {
      expect(await explain('search-email', pageQuery(ctx.app.db, { where: searchPredicate(one.email.slice(0, 8)), sort: '-created_at', limit: 50, count: 'none' }))).toMatch(/contacts_email_pattern_ix|contacts_search_trgm/);
      await timed('q=email prefix', async () => { expect((await admin.get(`/v1/contacts?q=${encodeURIComponent(one.email.slice(0, 8))}&limit=50`)).json().data.length).toBeGreaterThan(0); });
    }
    expect(await explain('search-trgm', pageQuery(ctx.app.db, { where: searchPredicate('sharma'), sort: '-created_at', limit: 50, count: 'none' }))).toMatch(/contacts_search_trgm|contacts_list_ix/);
    await timed('q=trigram', async () => { expect((await admin.get('/v1/contacts?q=sharma&limit=50&count=none')).json().data.length).toBe(50); });
    await timed('q=short prefix', async () => { expect((await admin.get('/v1/contacts?q=ra&limit=50&count=none')).json().data.length).toBe(50); });
  });

  it('query DSL: promoted column, jsonb key, fresh predicate', async () => {
    const resolver = await customFieldRegistry(ctx.app).load();
    const promoted = compileFilter({ and: [{ field: 'lifecycle', op: 'eq', value: 'lead' }, { field: 'cf.lead_source', op: 'eq', value: 'referral' }] }, resolver).where;
    expect(await explain('query-lead_source', pageQuery(ctx.app.db, { where: promoted, sort: '-created_at', limit: 50, count: 'none' }))).toMatch(/contacts_lead_source_ix|contacts_list_ix/);
    await timed('POST /contacts/query cf.lead_source', async () => {
      const r = await admin.post('/v1/contacts/query', { where: { and: [{ field: 'lifecycle', op: 'eq', value: 'lead' }, { field: 'cf.lead_source', op: 'eq', value: 'referral' }] }, limit: 50 });
      expect(r.json().data.length).toBe(50);
    });
    const jsonb = compileFilter({ field: 'cf.webinar_tag', op: 'eq', value: '21Sep-7' }, resolver).where;
    expect(await explain('query-jsonb', pageQuery(ctx.app.db, { where: jsonb, sort: '-created_at', limit: 50, count: 'none' }))).toContain('contacts_attributes_gin');
    await timed('POST /contacts/query cf.webinar_tag (GIN)', async () => {
      expect((await admin.post('/v1/contacts/query', { where: { field: 'cf.webinar_tag', op: 'eq', value: '21Sep-7' }, limit: 50, count: 'none' })).json().data.length).toBe(50);
    });
    await timed('GET /contacts/fresh-count', async () => { expect((await admin.get('/v1/contacts/fresh-count')).json().count).toBeGreaterThan(0); });
    await timed('POST /contacts/query wa_exported=false (fresh)', async () => {
      const r = await admin.post('/v1/contacts/query', { where: { and: [{ field: 'lifecycle', op: 'eq', value: 'lead' }, { field: 'wa_exported', op: 'eq', value: false }, { field: 'suppressed', op: 'eq', value: false }] }, limit: 50, count: 'estimate' });
      expect(r.json().data.length).toBe(50);
    });
  });

  describe('audience preview', () => {
    const PREVIEW_BUDGET_MS = 2_000;
    const explainAudience = async (label: string, input: AudienceDefinitionInput) => {
      const resolver = await customFieldRegistry(ctx.app).load();
      const q = buildAudience(audienceDefinition.parse(input), resolver);
      const r = await ctx.app.db.execute(sql`explain (format json) select 1 from ${contacts} where ${q.safeBase} limit 250000`);
      const text = JSON.stringify(r.rows[0]);
      plans[label] = (text.match(/"Index Name":"([^"]+)"/g) ?? []).join(' ');
      return text;
    };
    const previewed = async (label: string, audience: AudienceDefinitionInput) => {
      const call = async () => {
        const r = await admin.post('/v1/audience/preview', { audience });
        expect(r.statusCode, r.body).toBe(200);
        return r.json() as { total: number; tookMs: number };
      };
      await call();
      const t0 = performance.now();
      const out = await call();
      const ms = performance.now() - t0;
      process.stdout.write(`${label}: ${ms.toFixed(1)} ms (total ${out.total})\n`);
      expect(ms, label).toBeLessThan(PREVIEW_BUDGET_MS);
      return out;
    };

    it('every include source is index-backed', async () => {
      expect(await explainAudience('audience-fresh', { include: { allFresh: true } })).toContain('contacts_fresh_ix');
      expect(await explainAudience('audience-lead-source', { include: { leadSources: ['referral'] }, exclude: { recentlyContactedDays: null } }))
        .toMatch(/contacts_lead_source_ix|contacts_primary_lead_source_ix/);
      expect(await explainAudience('audience-webinar', { include: { filter: { where: { field: 'cf.webinar_tag', op: 'eq', value: '21Sep-7' } } }, exclude: { recentlyContactedDays: null } }))
        .toContain('contacts_attributes_gin');
    });

    it('previews the whole table, a lead source and a recency window inside budget', async () => {
      await previewed('preview all_fresh', { include: { allFresh: true }, limit: 50_000 });
      const ls = await previewed('preview lead source', { include: { leadSources: ['referral', 'organic'] }, exclude: { recentlyContactedDays: 3 }, limit: 50_000 });
      expect(ls.total).toBeGreaterThan(0);
      await previewed('preview lead source + webinar exclusion', {
        include: { leadSources: ['referral', 'organic'] },
        exclude: { recentlyContactedDays: 30, webinarTag: '21Sep-7' }, limit: 50_000,
      });
    });

    it('lists lead sources without scanning the table', async () => {
      const t0 = performance.now();
      const r = await admin.get('/v1/contacts/lead-sources');
      const ms = performance.now() - t0;
      process.stdout.write(`GET /contacts/lead-sources: ${ms.toFixed(1)} ms\n`);
      expect(r.json().data.length).toBe(SOURCES.length);
      expect(ms).toBeLessThan(PREVIEW_BUDGET_MS);
    });
  });
});
