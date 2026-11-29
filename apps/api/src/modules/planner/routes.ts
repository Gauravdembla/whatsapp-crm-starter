import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { plannerService } from './service.js';
import { plannerRulesService, ruleOut } from './rules.js';
import { autoPlanDto, autoPlanSettings, planDto, planEditBody, planListDto, planSettings, ruleBody, ruleDto, useResponse } from './schemas.js';
import { autoPlan, loadAutoPlan, saveAutoPlan } from './auto.js';
import { audit } from '../../lib/audit.js';

const idParams = z.object({ id: z.string().uuid() });

/** Run planner: suggested data sets and WABA numbers for a webinar, the owner's decisions, and his standing rules. */
const plannerRoutes: FastifyPluginAsyncZod = async (app) => {
  const T = ['planner'];
  const manage = app.requireUser(['admin', 'manager']);
  const svc = plannerService(app);
  const rules = plannerRulesService(app);

  app.post('/planner/plans', { preHandler: manage, schema: { tags: T, summary: 'Ask for a suggestion; it is built in the background', body: planSettings, response: { 202: planDto } } },
    async (req, reply) => reply.code(202).send(await svc.create(req.body, req)));
  app.get('/planner/plans', { preHandler: manage, schema: { tags: T, response: { 200: planListDto } } }, async () => svc.list());
  app.get('/planner/plans/:id', { preHandler: manage, schema: { tags: T, params: idParams, response: { 200: planDto } } }, async (req) => svc.get(req.params.id));
  app.patch('/planner/plans/:id', { preHandler: manage, schema: { tags: T, summary: 'Use or skip rows, change numbers, add notes', params: idParams, body: planEditBody, response: { 200: planDto } } },
    async (req) => svc.edit(req.params.id, req.body, req));
  app.post('/planner/plans/:id/use', { preHandler: manage, schema: { tags: T, summary: 'Make the run from this plan', params: idParams, response: { 201: useResponse } } },
    async (req, reply) => reply.code(201).send(await svc.use(req.params.id, req)));
  app.post('/planner/plans/:id/discard', { preHandler: manage, schema: { tags: T, params: idParams, response: { 204: z.null() } } },
    async (req, reply) => { await svc.discard(req.params.id, req); return reply.code(204).send(null); });
  app.delete('/planner/plans/:id', { preHandler: manage, schema: { tags: T, summary: 'Delete the plan from Plan a run; a run made from it stays as it is', params: idParams, response: { 204: z.null() } } },
    async (req, reply) => { await svc.remove(req.params.id, req); return reply.code(204).send(null); });
  app.post('/planner/plans/:id/waba-resuggest', { preHandler: manage, schema: { tags: T, summary: 'Pick the WABA numbers again in the background (live Meta check first), also after the plan was used; poll the plan until facts.wabaBuilding is false', params: idParams, response: { 202: planDto } } },
    async (req, reply) => reply.code(202).send(await svc.resuggestWaba(req.params.id, req)));
  app.post('/planner/plans/:id/waba-sheet', { preHandler: manage, schema: { tags: T, summary: 'Write the plan\'s WABA numbers to the WABA Using tab (A = batches, B = number)', params: idParams, response: { 200: planDto } } },
    async (req) => svc.writeWabaSheet(req.params.id, req));
  app.get('/planner/plans/:id/waba.csv', { preHandler: manage, schema: { tags: T, summary: 'Batch → WABA number list', params: idParams } }, async (req, reply) =>
    reply.header('content-type', 'text/csv; charset=utf-8').header('content-disposition', `attachment; filename="waba-plan-${req.params.id.slice(0, 8)}.csv"`).send(await svc.wabaCsv(req.params.id)));

  app.get('/planner/auto', { preHandler: manage, schema: { tags: T, summary: 'The automatic daily plan: its settings, time and last run', response: { 200: autoPlanDto } } }, async () => loadAutoPlan(app));
  app.put('/planner/auto', { preHandler: manage, schema: { tags: T, summary: 'Switch the automatic plan on or off and set its size', body: autoPlanSettings, response: { 200: autoPlanDto } } },
    async (req) => saveAutoPlan(app, req.body, req));
  app.post('/planner/auto/run', { preHandler: manage, schema: { tags: T, summary: 'Build today\'s plan now, as the 04:30 job would', response: { 200: autoPlanDto } } }, async (req) => {
    const r = await autoPlan(app);
    await audit(app.db, req, { action: 'planner.auto.run', entityType: 'planner_auto', entityId: 'planner_auto', changes: { after: r } });
    return loadAutoPlan(app);
  });

  app.get('/planner/rules', { preHandler: manage, schema: { tags: T, response: { 200: z.object({ data: z.array(ruleDto) }) } } }, async () => ({ data: (await rules.list()).map(ruleOut) }));
  app.post('/planner/rules', { preHandler: manage, schema: { tags: T, summary: 'Save standing feedback (never / always / max for a data set, never / batches for a WABA number)', body: ruleBody, response: { 201: ruleDto } } },
    async (req, reply) => reply.code(201).send(ruleOut(await rules.save(req.body, req))));
  app.delete('/planner/rules/:id', { preHandler: manage, schema: { tags: T, params: idParams, response: { 204: z.null() } } },
    async (req, reply) => { await rules.remove(req.params.id, req); return reply.code(204).send(null); });
};
export default plannerRoutes;
