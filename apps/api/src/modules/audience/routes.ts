import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { audienceService } from './service.js';
import { audiencePreviewDto, leadSourcesDto, leadSourcesQuery, previewBody } from './schemas.js';

const audienceRoutes: FastifyPluginAsyncZod = async (app) => {
  const svc = audienceService(app);
  const T = ['audience'];
  const read = app.requireScope('campaigns:read', ['admin', 'manager', 'agent']);

  app.post('/audience/preview', {
    preHandler: read,
    schema: { tags: T, body: previewBody, response: { 200: audiencePreviewDto } },
  }, async (req) => svc.preview(req.body.audience));

  // Lives here rather than in the contacts module because it exists to drive the audience builder's
  // lead-source picker; it is scoped as a contacts read.
  app.get('/contacts/lead-sources', {
    preHandler: app.requireScope('contacts:read'),
    schema: { tags: [...T, 'contacts'], querystring: leadSourcesQuery, response: { 200: leadSourcesDto } },
  }, async (req) => svc.leadSources(req.query));
};
export default audienceRoutes;
