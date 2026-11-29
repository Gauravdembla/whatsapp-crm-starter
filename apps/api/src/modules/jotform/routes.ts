import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { audit } from '../../lib/audit.js';
import { listQuestions, submitPayment, suggestMapping } from './client.js';
import { questionsDto, recordPaymentBody, recordPaymentDto, settingsBody, settingsDto } from './schemas.js';
import { JOTFORM_SETTINGS_KEY, loadJotformKey, loadJotformSettings, saveJotformSettings, type Mapping } from './settings.js';

const T = ['jotform'];

const jotformRoutes: FastifyPluginAsyncZod = async (app) => {
  const view = async () => ({ ...(await loadJotformSettings(app)), hasApiKey: (await loadJotformKey(app)) !== null });

  app.get('/jotform/settings', { preHandler: app.requireUser(['admin', 'manager']), schema: { tags: T, response: { 200: settingsDto } } }, view);

  app.put('/jotform/settings', { preHandler: app.requireUser(['admin']), schema: { tags: T, summary: 'Save the form id, the field mapping, or the API key (never shown again)', body: settingsBody, response: { 200: settingsDto } } }, async (req) => {
    const { apiKey, mapping, ...patch } = req.body;
    const cleaned = mapping ? (Object.fromEntries(Object.entries(mapping).filter(([, v]) => v)) as Mapping) : undefined;
    const next = await saveJotformSettings(app, { ...patch, ...(cleaned ? { mapping: cleaned } : {}) }, apiKey, req.auth?.kind === 'user' ? req.auth.id : null);
    await audit(app.db, req, { action: 'jotform.settings', entityType: 'integration_settings', entityId: JOTFORM_SETTINGS_KEY, changes: { after: { ...next, apiKeyChanged: Boolean(apiKey) } } });
    return view();
  });

  app.get('/jotform/questions', { preHandler: app.requireUser(['admin', 'manager']), schema: { tags: T, summary: 'The form\'s questions from JotForm, with a suggested mapping', response: { 200: questionsDto } } }, async () => {
    const questions = await listQuestions(app);
    return { questions, suggested: suggestMapping(questions) };
  });

  app.post('/jotform/payments', { preHandler: app.requireUser(['admin', 'manager']), schema: { tags: T, summary: 'Record a payment through the JotForm form, so it reaches the payments sheet the usual way', body: recordPaymentBody, response: { 201: recordPaymentDto } } }, async (req, reply) => {
    const { contactId, ...entry } = req.body;
    const out = await submitPayment(app, { ...entry, email: entry.email ?? null, product: entry.product ?? null, notes: entry.notes ?? null });
    await audit(app.db, req, { action: 'jotform.payment', entityType: contactId ? 'contact' : 'jotform_submission', entityId: contactId ?? out.submissionId, changes: { after: { ...entry, paidAt: entry.paidAt.toISOString(), submissionId: out.submissionId } } });
    reply.status(201);
    return out;
  });
};

export default jotformRoutes;
