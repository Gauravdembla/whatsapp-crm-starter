import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { campaignUsageService } from './service.js';
import { usageLookupBody, usageLookupResponse, usageMarkBody, usageMarkResponse } from './schemas.js';

/**
 * For Google Sheets (Apps Script) and other tools that send campaigns outside the CRM: ask when each
 * number was last sent anything, and stamp the numbers that were sent today so every rule sees it.
 */
const campaignUsageRoutes: FastifyPluginAsyncZod = async (app) => {
  const svc = campaignUsageService(app);
  const T = ['campaign-usage'];

  app.post('/contacts/usage/lookup', {
    preHandler: app.requireScope('contacts:read', ['admin', 'manager', 'agent']),
    schema: {
      tags: T, summary: 'Last send date and status for a list of numbers',
      description: 'Up to 5,000 numbers per call, in any spelling; the answer keeps the same order and spelling. Nothing changes in the CRM.',
      body: usageLookupBody, response: { 200: usageLookupResponse },
    },
  }, async (req) => svc.lookup(req.body.phones));

  app.post('/contacts/usage/mark', {
    preHandler: app.requireScope('usage:write', ['admin', 'manager']),
    schema: {
      tags: T, summary: 'Record that these numbers were sent a campaign',
      description: 'Stamps each matched contact with the label and date, exactly as a daily run does, so cooldown, the recency skip and the Data usage log all count it. Safe to call twice: a number already stamped with this label on this day is left alone.',
      body: usageMarkBody, response: { 200: usageMarkResponse },
    },
  }, async (req) => svc.mark(req.body, req));
};
export default campaignUsageRoutes;
