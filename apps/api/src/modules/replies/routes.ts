import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { paged } from '../../lib/pagination.js';
import { repliesService } from './service.js';
import { z } from 'zod';
import { okResponse } from '../auth/schemas.js';
import { ignoreRulesService } from './ignore-rules.js';
import {
  createIgnoreRuleBody, ignoreRuleDto, ignoreRuleResult, interestBackfillBody, interestBackfillResult, listRepliesQuery, patchIgnoreRuleBody,
  repliesSummaryQuery, repliesSummaryResponse, replyDto, setInterestBody,
} from './schemas.js';

/** What contacts sent back: every inbound WhatsApp message, grouped so the noise is visible. */
const replyRoutes: FastifyPluginAsyncZod = async (app) => {
  const svc = repliesService(app);
  const rules = ignoreRulesService(app);
  const T = ['replies'];
  const R = ['replies:ignore-rules'];
  const read = app.requireScope('contacts:read');
  const manage = app.requireUser(['admin', 'manager']);
  const idParam = z.object({ id: z.string().uuid() });

  app.get('/replies/summary', {
    preHandler: read,
    schema: {
      tags: T, summary: 'Every distinct reply with how often it came',
      description: 'Grouped by the reply text ignoring case, most frequent first. Messages with no text group by their type instead.',
      querystring: repliesSummaryQuery, response: { 200: repliesSummaryResponse },
    },
  }, async (req) => svc.summary(req.query));

  app.get('/replies', {
    preHandler: read,
    schema: {
      tags: T, summary: 'Individual replies, newest first',
      description: 'Pass `text` with the value from a summary row to see every contact who sent that exact reply.',
      querystring: listRepliesQuery, response: { 200: paged(replyDto) },
    },
  }, async (req) => svc.list(req.query));

  app.patch('/replies/:id/interest', {
    preHandler: manage,
    schema: {
      tags: T, summary: 'Correct what a reply says about interest',
      params: z.object({ id: z.coerce.number().int().positive() }), body: setInterestBody, response: { 200: okResponse },
    },
  }, async (req) => {
    await svc.setInterest(req.params.id, req.body.interest, req);
    return { ok: true as const };
  });

  app.post('/replies/interest/backfill', {
    preHandler: manage,
    schema: {
      tags: T, summary: 'Judge older typed replies for interest',
      description: 'Replies that arrived before the interest check existed have no verdict. This hands the last N days to the AI (up to 5,000 at a time).',
      body: interestBackfillBody, response: { 200: interestBackfillResult },
    },
  }, async (req) => svc.backfillInterest(req.body.days));

  app.get('/reply-ignore-rules', {
    preHandler: read,
    schema: { tags: R, summary: 'Patterns that hide auto-replies from the report', response: { 200: z.array(ignoreRuleDto) } },
  }, async () => rules.list());

  app.post('/reply-ignore-rules', {
    preHandler: manage,
    schema: {
      tags: R, summary: 'Hide a reply from the report',
      description: 'Applies to replies already stored as well as ones still to arrive. Nothing is deleted, and an ignored reply is still suppressed if it asks to stop.',
      body: createIgnoreRuleBody, response: { 201: ignoreRuleResult },
    },
  }, async (req, reply) => {
    reply.status(201);
    return rules.create(req.body, req);
  });

  app.patch('/reply-ignore-rules/:id', {
    preHandler: manage,
    schema: { tags: R, params: idParam, body: patchIgnoreRuleBody, response: { 200: ignoreRuleResult } },
  }, async (req) => rules.patch(req.params.id, req.body, req));

  app.delete('/reply-ignore-rules/:id', {
    preHandler: manage,
    schema: {
      tags: R, summary: 'Stop hiding these replies',
      description: 'The replies this rule was hiding reappear in the report unless another rule covers them.',
      params: idParam, response: { 200: okResponse },
    },
  }, async (req) => {
    await rules.remove(req.params.id, req);
    return { ok: true as const };
  });
};
export default replyRoutes;
