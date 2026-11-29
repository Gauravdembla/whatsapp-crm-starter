import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import type { FastifyReply } from 'fastify';
import multipart from '@fastify/multipart';
import { format } from '@fast-csv/format';
import { badRequest } from '../../lib/errors.js';
import { paged } from '../../lib/pagination.js';
import { importsService } from './service.js';
import { applyAccepted, checkAccepted, importDto, importIdParam, listImportsQuery, listStagedQuery, mappingResult, pasteBody, putMappingBody, stagedCsvQuery, stagedRowDto } from './schemas.js';
import { csvSafe } from '../../lib/csv.js';

const MAX_UPLOAD = 500 * 1024 * 1024;

/** CSV import flow: upload (multipart) → mapping (validates the first 1,000 rows) → apply (tracked job `contacts.import`). */
type ImportRecord = Awaited<ReturnType<ReturnType<typeof importsService>['getRow']>>;

/** The clean list as the owner exports it: Name, Email, Mobile in 91 form, Lead Source, then the pasted columns as they were. */
const importRoutes: FastifyPluginAsyncZod = async (app) => {
  const svcForCsv = importsService(app);
  async function cleanCsv(reply: FastifyReply, row: ImportRecord, headers: string[]) {
    const leadSource = (row.constants as Record<string, string> | null)?.['cf.lead_source'] ?? '';
    reply.raw.writeHead(200, { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="clean-${row.id}.csv"` });
    reply.hijack();
    const csv = format({ headers: ['Name', 'Email', 'Mobile', 'Lead Source', ...headers] });
    csv.pipe(reply.raw);
    for await (const r of svcForCsv.stagedRows(row.id, 'clean')) {
      const ok = csv.write([r.name ?? '', r.email ?? '', r.phone ? r.phone.replace(/^\+/, '') : '', leadSource, ...headers.map(h => r.raw[h] ?? '')].map(csvSafe));
      if (!ok) await new Promise<void>(res => csv.once('drain', () => res()));
    }
    csv.end();
    return reply;
  }

  await app.register(multipart, { limits: { fileSize: MAX_UPLOAD, files: 1 } });
  const svc = importsService(app);
  const T = ['imports'];
  const guard = app.requireUser(['admin', 'manager']);

  app.post('/imports', { preHandler: guard, schema: { tags: T, consumes: ['multipart/form-data'], response: { 201: importDto } } }, async (req, reply) => {
    const file = await req.file();
    if (!file) throw badRequest('Upload a CSV file in the "file" field');
    reply.status(201);
    return svc.upload(file, req);
  });
  app.post('/imports/paste', {
    preHandler: guard, bodyLimit: 64 * 1024 * 1024,
    schema: { tags: T, summary: 'Data Cleaner: rows pasted from Google Sheets or Excel', body: pasteBody, response: { 201: importDto } },
  }, async (req, reply) => {
    reply.status(201);
    return svc.paste(req.body, req);
  });
  app.get('/imports', { preHandler: guard, schema: { tags: T, querystring: listImportsQuery, response: { 200: paged(importDto) } } }, async (req) => svc.list(req.query));
  app.get('/imports/:id', { preHandler: guard, schema: { tags: T, params: importIdParam, response: { 200: importDto } } }, async (req) => svc.get(req.params.id));
  app.put('/imports/:id/mapping', { preHandler: guard, schema: { tags: T, params: importIdParam, body: putMappingBody, response: { 200: mappingResult } } }, async (req) => svc.setMapping(req.params.id, req.body, req));
  app.post('/imports/:id/check', {
    preHandler: guard,
    schema: { tags: T, summary: 'Stage every row with what apply would do to it', params: importIdParam, response: { 202: checkAccepted } },
  }, async (req, reply) => {
    reply.status(202);
    return svc.check(req.params.id, req);
  });
  app.get('/imports/:id/staged', { preHandler: guard, schema: { tags: T, params: importIdParam, querystring: listStagedQuery, response: { 200: paged(stagedRowDto) } } }, async (req) => svc.staged(req.params.id, req.query));
  app.get('/imports/:id/staged.csv', { preHandler: guard, schema: { tags: T, params: importIdParam, querystring: stagedCsvQuery } }, async (req, reply) => {
    const row = await svc.getRow(req.params.id);
    const headers = row.headers.filter(h => h !== '__sheet_row');
    if (req.query.outcome === 'clean') return cleanCsv(reply, row, headers);
    reply.raw.writeHead(200, { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="import-${row.id}-${req.query.outcome ?? 'all'}.csv"` });
    reply.hijack();
    const csv = format({ headers: [row.sourceKind === 'paste' ? 'pasted_row' : 'sheet_row', 'outcome', 'reason', ...headers] });
    csv.pipe(reply.raw);
    for await (const r of svc.stagedRows(row.id, req.query.outcome)) {
      const ok = csv.write([r.sheetRow ?? r.rowNumber, r.outcome, r.reason ?? '', ...headers.map(h => r.raw[h] ?? '')].map(csvSafe));
      if (!ok) await new Promise<void>(res => csv.once('drain', () => res()));
    }
    csv.end();
    return reply;
  });
  app.post('/imports/:id/apply', { preHandler: guard, schema: { tags: T, params: importIdParam, response: { 202: applyAccepted } } }, async (req, reply) => {
    reply.status(202);
    return svc.apply(req.params.id, req);
  });

  app.get('/imports/:id/errors.csv', { preHandler: guard, schema: { tags: T, params: importIdParam } }, async (req, reply) => {
    const row = await svc.getRow(req.params.id);
    reply.raw.writeHead(200, { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="import-${row.id}-errors.csv"` });
    reply.hijack();
    const csv = format({ headers: ['row', 'code', 'message', ...row.headers] });
    csv.pipe(reply.raw);
    for await (const e of svc.errors(row.id)) {
      const ok = csv.write([e.row_number, e.error_code, e.message ?? '', ...row.headers.map(h => e.raw[h] ?? '')].map(csvSafe));
      if (!ok) await new Promise<void>(res => csv.once('drain', () => res()));
    }
    csv.end();
    return reply;
  });
};
export default importRoutes;
