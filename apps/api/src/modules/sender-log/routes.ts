import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { senderLogService } from './service.js';
import { senderLogQuery, senderLogResponse } from './schemas.js';

/** Which WABA numbers sent each day's batches, and their quality rating at the time. */
const senderLogRoutes: FastifyPluginAsyncZod = async (app) => {
  const svc = senderLogService(app);
  app.get('/sender-log', {
    preHandler: app.requireScope('campaigns:read', ['admin', 'manager', 'agent']),
    schema: { tags: ['sender-log'], summary: 'WABA numbers used per campaign day, with their quality rating then', querystring: senderLogQuery, response: { 200: senderLogResponse } },
  }, async (req) => svc.list(req.query));
};
export default senderLogRoutes;
