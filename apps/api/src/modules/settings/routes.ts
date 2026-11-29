import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { integrationSettings } from '@aoe/db';
import { audit } from '../../lib/audit.js';
import { badRequest } from '../../lib/errors.js';
import { GOOGLE_SHEETS_KEY, getGoogleSheetsClient, loadGoogleSheetsSettings, normalisePrivateKey } from '../../lib/google-sheets.js';

const googleSheetsDto = z.object({ clientEmail: z.string().nullable(), spreadsheetId: z.string().nullable(), hasPrivateKey: z.boolean(), updatedAt: z.date().nullable() });
const googleSheetsBody = z.object({
  clientEmail: z.string().email(), spreadsheetId: z.string().trim().min(1).max(200),
  privateKey: z.string().min(1).refine((k) => /-----BEGIN (RSA )?PRIVATE KEY-----/.test(k), 'Expected a PEM private key').optional(),
});
const testResponse = z.object({ ok: z.literal(true), spreadsheetId: z.string(), title: z.string(), sheets: z.array(z.string()) });

const settingsRoutes: FastifyPluginAsyncZod = async (app) => {
  const db = app.db; const T = ['settings']; const admin = app.requireUser(['admin']);

  const view = async () => {
    const s = await loadGoogleSheetsSettings(app);
    return { clientEmail: s.config.clientEmail ?? null, spreadsheetId: s.config.spreadsheetId ?? null, hasPrivateKey: s.privateKey !== null, updatedAt: s.updatedAt };
  };

  app.get('/settings/google-sheets', { preHandler: admin, schema: { tags: T, response: { 200: googleSheetsDto } } }, view);

  app.put('/settings/google-sheets', { preHandler: admin, schema: { tags: T, body: googleSheetsBody, response: { 200: googleSheetsDto } } }, async (req) => {
    const config = { clientEmail: req.body.clientEmail.trim(), spreadsheetId: req.body.spreadsheetId };
    const secret = req.body.privateKey ? { secretEnc: app.cipher.encrypt(normalisePrivateKey(req.body.privateKey)) } : {};
    await db.insert(integrationSettings).values({ key: GOOGLE_SHEETS_KEY, config, updatedBy: req.auth!.id, updatedAt: new Date(), ...secret })
      .onConflictDoUpdate({ target: integrationSettings.key, set: { config, updatedBy: req.auth!.id, updatedAt: new Date(), ...secret } });
    await audit(db, req, { action: 'settings.google_sheets.update', entityType: 'integration_settings', entityId: GOOGLE_SHEETS_KEY, changes: { after: { ...config, privateKeyChanged: Boolean(req.body.privateKey) } } });
    return view();
  });

  app.post('/settings/google-sheets/test', { preHandler: admin, schema: { tags: T, response: { 200: testResponse } } }, async (req) => {
    const client = await getGoogleSheetsClient(app);
    try {
      const info = await client.getSpreadsheet();
      await audit(db, req, { action: 'settings.google_sheets.test', entityType: 'integration_settings', entityId: GOOGLE_SHEETS_KEY, changes: { ok: true, title: info.title } });
      return { ok: true as const, ...info };
    } catch (e) {
      const message = (e as Error).message;
      await audit(db, req, { action: 'settings.google_sheets.test', entityType: 'integration_settings', entityId: GOOGLE_SHEETS_KEY, changes: { ok: false, error: message } });
      throw badRequest(`Google Sheets test failed: ${message}`);
    }
  });
};
export default settingsRoutes;
