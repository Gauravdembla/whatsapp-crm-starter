import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { makeApp, truncateAll } from './helpers.js';
import { api, seedAuth, seedCustomFields, type Api } from './contacts-helpers.js';
import { q } from './messaging-helpers.js';
import { runImport } from '../src/jobs/contacts-import.js';
import { sniffDelimiter, uniqueHeaders } from '../src/modules/imports/csv.js';

const BOUNDARY = 'xxAOExx';
const multipart = (csv: string | Buffer, filename = 'contacts.csv') => ({
  headers: { 'content-type': `multipart/form-data; boundary=${BOUNDARY}` },
  payload: Buffer.concat([
    Buffer.from(`--${BOUNDARY}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: text/csv\r\n\r\n`),
    Buffer.isBuffer(csv) ? csv : Buffer.from(csv), Buffer.from(`\r\n--${BOUNDARY}--\r\n`),
  ]),
});

const SAMPLE = [
  'Name;Email;Mobile;Flag;Tags;Lead Source;City;Score Points',
  'Ravi Kumar;Ravi@Example.com;98765 43210;Leads;VIP|Sep;facebook;Delhi;10',
  'Existing Person;existing@aoe.test;9876543211;;;google;;5',
  'Bad Phone;bad@aoe.test;123;;;;;',
  'No Identity;;;;;;;',
  'Weird;weird@aoe.test;9876543213;VIPs;;;;',
  'Bad Score;score@aoe.test;9876543214;;;;;abc',
  'Dupe;ravi@example.com;9876543215;;;;;',
  'Suppressed;sup@aoe.test;9876543216;;;;;',
  'Customer One;cust@aoe.test;9876543217;customer;Gold;;Mumbai;7',
  'Email Only;only@aoe.test;;;;;;',
].join('\r\n');
const MAPPING = { Name: 'name', Email: 'email', Mobile: 'phone', Flag: 'lifecycle', Tags: 'tags', 'Lead Source': 'cf.lead_source', City: 'cf.city', 'Score Points': 'cf:new:Score Points:number' };

describe('imports', () => {
  let ctx: Awaited<ReturnType<typeof makeApp>>;
  let t: Awaited<ReturnType<typeof seedAuth>>;
  let admin: Api;
  let H: Record<string, string>;
  beforeAll(async () => { ctx = await makeApp(); });
  afterAll(async () => { await ctx.close(); });
  beforeEach(async () => {
    await truncateAll(ctx.pool);
    t = await seedAuth(ctx.app);
    await seedCustomFields(ctx.app);
    admin = api(ctx.app, { bearer: t.admin });
    H = { authorization: `Bearer ${t.admin}` };
  });

  const upload = async (csv: string | Buffer, headers = H) => {
    const m = multipart(csv);
    const r = await ctx.app.inject({ method: 'POST', url: '/v1/imports', headers: { ...headers, ...m.headers }, payload: m.payload });
    expect(r.statusCode, r.body).toBe(201);
    return r.json() as Record<string, unknown> & { id: string; headers: string[]; suggestedMapping: Record<string, string | null> };
  };
  const applyAndRun = async (id: string) => {
    const a = await admin.post(`/v1/imports/${id}/apply`);
    expect(a.statusCode, a.body).toBe(202);
    const { jobId } = a.json() as { jobId: string };
    const result = await runImport(ctx.app, { jobId, importId: id, actor: { kind: 'user', id: t.adminId, role: 'admin', email: 'admin@aoe.test' } });
    return { jobId, result: result! };
  };

  it('csv helpers: delimiter sniffing and header de-duplication', () => {
    expect(sniffDelimiter('a,b;c\n1,2;3')).toBe(',');
    expect(sniffDelimiter('a;b;c\n')).toBe(';');
    expect(sniffDelimiter('a\tb\tc')).toBe('\t');
    expect(sniffDelimiter('"x,y,z";b;c')).toBe(';');
    expect(uniqueHeaders(['Name', '', 'Name', 'name'])).toEqual(['Name', 'column_2', 'Name_2', 'name']);
  });

  it('upload sniffs BOM + delimiter, returns headers, 20 sample rows, row count and a suggested mapping; agents are refused', async () => {
    const m = multipart(SAMPLE);
    expect((await ctx.app.inject({ method: 'POST', url: '/v1/imports', headers: { authorization: `Bearer ${t.agent}`, ...m.headers }, payload: m.payload })).statusCode).toBe(403);
    expect((await ctx.app.inject({ method: 'POST', url: '/v1/imports', headers: H, payload: {} })).statusCode).toBe(406);
    const csv = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(SAMPLE + '\r\n' + Array.from({ length: 30 }, (_, i) => `P${i};;90000000${String(i).padStart(2, '0')};;;;;`).join('\r\n'))]);
    const r = await upload(csv);
    expect(r).toMatchObject({ status: 'uploaded', originalFilename: 'contacts.csv', delimiter: ';', rowCountEstimate: 40, mapping: null, inserted: 0 });
    expect(r.headers).toEqual(['Name', 'Email', 'Mobile', 'Flag', 'Tags', 'Lead Source', 'City', 'Score Points']);
    expect((r['sampleRows'] as unknown[]).length).toBe(20);
    expect((r['sampleRows'] as Record<string, string>[])[0]).toEqual({ Name: 'Ravi Kumar', Email: 'Ravi@Example.com', Mobile: '98765 43210', Flag: 'Leads', Tags: 'VIP|Sep', 'Lead Source': 'facebook', City: 'Delhi', 'Score Points': '10' });
    expect(r.suggestedMapping).toEqual({ Name: 'name', Email: 'email', Mobile: 'phone', Flag: 'lifecycle', Tags: 'tags', 'Lead Source': 'cf.lead_source', City: 'cf.city', 'Score Points': null });
    const g = await admin.get(`/v1/imports/${r.id}`);
    expect(g.json()).toMatchObject({ id: r.id, sizeBytes: csv.length, suggestedMapping: r.suggestedMapping });
    const list = await admin.get('/v1/imports?limit=1');
    expect(list.json().data.map((x: { id: string }) => x.id)).toEqual([r.id]);
  });

  it('mapping validation: rejects bad mappings, creates cf:new fields, reports invalid rows from the first 1,000', async () => {
    const { id } = await upload(SAMPLE);
    const put = (mapping: Record<string, string | null>, options: Record<string, unknown> = {}) => admin.put(`/v1/imports/${id}/mapping`, { mapping, options });
    expect((await put({ Nope: 'name', Mobile: 'phone' })).json().detail).toMatch(/unknown column "Nope"/);
    expect((await put({ Name: 'name' })).json().detail).toMatch(/phone or an email/);
    expect((await put({ Mobile: 'phone', Email: 'phone' })).json().detail).toMatch(/Two columns/);
    expect((await put({ Mobile: 'phone', City: 'cf.nope' })).json().detail).toMatch(/Unknown custom field/);
    expect((await put({ Mobile: 'bogus' })).statusCode).toBe(400);
    const ok = await put(MAPPING, { tags: ['Imported Sep'] });
    expect(ok.statusCode, ok.body).toBe(200);
    expect(ok.json()).toMatchObject({ checked: 10, valid: 6, mapping: { ...MAPPING, 'Score Points': 'cf.score_points' }, options: { lifecycle: 'lead', onConflict: 'update', matchBy: ['phone', 'email'], tags: ['Imported Sep'], defaultCountry: 'IN', skipSuppressed: true } });
    expect(ok.json().invalid).toEqual([
      { row: 4, code: 'invalid_phone', message: expect.stringContaining('"123"') },
      { row: 5, code: 'missing_identity', message: expect.any(String) },
      { row: 6, code: 'invalid_lifecycle', message: 'Unknown lifecycle "VIPs"' },
      { row: 7, code: 'invalid_value', message: expect.stringContaining('expected a number') },
    ]);
    const def = await admin.get('/v1/custom-fields');
    expect(def.json().find((d: { key: string }) => d.key === 'score_points')).toMatchObject({ label: 'Score Points', type: 'number', storage: 'jsonb' });
    expect((await admin.get(`/v1/imports/${id}`)).json()).toMatchObject({ status: 'mapped', mapping: { 'Score Points': 'cf.score_points' } });
    expect((await put({ ...MAPPING, 'Score Points': 'cf.score_points' })).statusCode).toBe(200);
  });

  it('apply end to end: inserts, updates, skips suppressed/duplicates, records errors, tags, activities, events and errors.csv', async () => {
    await admin.post('/v1/contacts', { name: 'Old', phone: '9876543211', lifecycle: 'customer' });
    await admin.post('/v1/suppressions', { phone: '9876543216' });
    const { id } = await upload(SAMPLE);
    expect((await admin.post(`/v1/imports/${id}/apply`)).statusCode).toBe(409);
    expect((await admin.put(`/v1/imports/${id}/mapping`, { mapping: MAPPING, options: { tags: ['Imported Sep'], lifecycle: 'webinar_lead' } })).statusCode).toBe(200);
    const { jobId, result } = await applyAndRun(id);
    expect(result).toEqual({ inserted: 3, updated: 1, skipped: 0, errored: 6, processed: 10, cancelled: false });
    const imp = (await admin.get(`/v1/imports/${id}`)).json();
    expect(imp).toMatchObject({ status: 'succeeded', jobId, inserted: 3, updated: 1, skipped: 0, errored: 6 });
    expect(imp.finishedAt).not.toBeNull();
    expect((await admin.get(`/v1/jobs/${jobId}`)).json()).toMatchObject({ status: 'succeeded', processed: 10, failed: 6, total: 10, result: { inserted: 3 } });

    const ravi = (await admin.get('/v1/contacts/lookup?phone=9876543210')).json();
    expect(ravi).toMatchObject({ name: 'Ravi Kumar', email: 'ravi@example.com', lifecycle: 'lead', customFields: { lead_source: 'facebook', city: 'Delhi', score_points: 10 } });
    expect(ravi.tags.map((x: { name: string }) => x.name).sort()).toEqual(['Imported Sep', 'Sep', 'VIP']);
    const existing = (await admin.get('/v1/contacts/lookup?phone=9876543211')).json();
    expect(existing).toMatchObject({ name: 'Existing Person', email: 'existing@aoe.test', lifecycle: 'customer', customFields: { lead_source: 'google', score_points: 5 } });
    expect(existing.tags.map((x: { name: string }) => x.name)).toEqual(['Imported Sep']);
    expect((await admin.get('/v1/contacts/lookup?phone=9876543217')).json()).toMatchObject({ name: 'Customer One', lifecycle: 'customer', customFields: { city: 'Mumbai', score_points: 7 } });
    expect((await admin.get('/v1/contacts/lookup?email=only@aoe.test')).json()).toMatchObject({ name: 'Email Only', lifecycle: 'webinar_lead', phone: null });
    expect((await admin.get('/v1/contacts/lookup?phone=9876543216')).statusCode).toBe(404);

    const errors = await q<{ row_number: number; error_code: string; raw: Record<string, string> }>(ctx.app, `select row_number, error_code, raw from import_row_errors where import_job_id = $1 order by row_number`, [id]);
    expect(errors.map(e => [e.row_number, e.error_code])).toEqual([[4, 'invalid_phone'], [5, 'missing_identity'], [6, 'invalid_lifecycle'], [7, 'invalid_value'], [8, 'duplicate_in_file'], [9, 'suppressed']]);
    expect(errors[0]!.raw).toMatchObject({ Name: 'Bad Phone', Mobile: '123' });
    const csv = await ctx.app.inject({ method: 'GET', url: `/v1/imports/${id}/errors.csv`, headers: H });
    expect(csv.headers['content-type']).toContain('text/csv');
    const lines = csv.body.trim().split('\n');
    expect(lines[0]).toBe('row,code,message,Name,Email,Mobile,Flag,Tags,Lead Source,City,Score Points');
    expect(lines.length).toBe(7);
    expect(lines[1]).toContain('4,invalid_phone,');
    expect(lines[6]).toContain('9,suppressed,');

    const acts = await q<{ action: string; n: number }>(ctx.app, `select data->>'action' as action, count(*)::int as n from activities where type = 'imported' group by 1 order by 1`);
    expect(acts).toEqual([{ action: 'inserted', n: 3 }, { action: 'updated', n: 1 }]);
    const ev = await q<{ type: string; payload: Record<string, unknown> }>(ctx.app, `select type, payload from domain_events where payload ? 'importId' order by type`);
    expect(ev.map(e => [e.type, e.payload['count']])).toEqual([['contact.created', 3], ['contact.updated', 1]]);
    expect((await q<{ n: number }>(ctx.app, `select count(*)::int as n from audit_log where job_id = $1 and action = 'import.run'`, [jobId]))[0]!.n).toBe(1);
    expect((await admin.post(`/v1/imports/${id}/apply`)).statusCode).toBe(409);
  });

  it('onConflict skip / error and matchBy phone-only conflicts', async () => {
    const first = await upload(SAMPLE);
    await admin.put(`/v1/imports/${first.id}/mapping`, { mapping: MAPPING });
    await applyAndRun(first.id);
    const skip = await upload(SAMPLE);
    await admin.put(`/v1/imports/${skip.id}/mapping`, { mapping: MAPPING, options: { onConflict: 'skip' } });
    expect((await applyAndRun(skip.id)).result).toMatchObject({ inserted: 0, updated: 0, skipped: 5, errored: 5 });
    const err = await upload(SAMPLE);
    await admin.put(`/v1/imports/${err.id}/mapping`, { mapping: MAPPING, options: { onConflict: 'error' } });
    expect((await applyAndRun(err.id)).result).toMatchObject({ inserted: 0, updated: 0, skipped: 0, errored: 10 });
    expect((await q<{ n: number }>(ctx.app, `select count(*)::int as n from import_row_errors where import_job_id = $1 and error_code = 'exists'`, [err.id]))[0]!.n).toBe(5);

    const byPhone = await upload('Name,Email,Mobile\nTaken Email,ravi@example.com,9876500001\nRavi Renamed,new@aoe.test,9876543210\n');
    await admin.put(`/v1/imports/${byPhone.id}/mapping`, { mapping: { Name: 'name', Email: 'email', Mobile: 'phone' }, options: { matchBy: ['phone'] } });
    expect((await applyAndRun(byPhone.id)).result).toMatchObject({ inserted: 0, updated: 1, errored: 1 });
    const e = await q<{ error_code: string; message: string }>(ctx.app, `select error_code, message from import_row_errors where import_job_id = $1`, [byPhone.id]);
    expect(e[0]).toEqual({ error_code: 'conflict', message: 'The email already belongs to another contact' });
    expect((await admin.get('/v1/contacts/lookup?phone=9876543210')).json()).toMatchObject({ name: 'Ravi Renamed', email: 'ravi@example.com' });
  });

  it.skipIf(!process.env['PERF'])('PERF: imports 100k rows in under 60 s', async () => {
    const N = 100_000;
    const lines = ['Name,Email,Mobile,Lead Source,Tags'];
    for (let i = 0; i < N; i++) lines.push(`Person ${i},person${i}@perf.test,9${String(100000000 + i).slice(-9)},${i % 3 ? 'facebook' : 'google'},Perf`);
    const { id } = await upload(lines.join('\n'));
    await admin.put(`/v1/imports/${id}/mapping`, { mapping: { Name: 'name', Email: 'email', Mobile: 'phone', 'Lead Source': 'cf.lead_source', Tags: 'tags' } });
    const started = Date.now();
    const { result } = await applyAndRun(id);
    const seconds = (Date.now() - started) / 1000;
    console.log(`import of ${N} rows: ${seconds.toFixed(1)}s`);
    expect(result).toMatchObject({ inserted: N, errored: 0 });
    expect(seconds).toBeLessThan(60);
    expect((await q<{ n: number }>(ctx.app, `select count(*)::int as n from contact_tags`))[0]!.n).toBe(N);
  }, 180_000);
});
