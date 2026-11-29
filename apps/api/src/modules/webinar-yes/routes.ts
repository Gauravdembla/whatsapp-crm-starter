import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { sql } from 'drizzle-orm';
import { audit } from '../../lib/audit.js';
import { badRequest } from '../../lib/errors.js';
import { runYesCheck } from './check.js';
import { loadYesSettings, saveYesSettings } from './settings.js';
import { sendMissing, type SendWindow } from './send.js';
import { yesReportQuery, yesReportResponse, yesSendBody, yesSendResponse, yesSettingsBody, yesSettingsDto } from './schemas.js';

interface Row { id: string; webinar_tag: string; phone_e164: string; name: string | null; email: string | null; button: string; pressed_at: string; status: string; first_missing_at: string | null; checked_at: string; sent_at: string | null; attempts: number; last_error: string | null; response_status: number | null; unsubscribed: boolean; waba: string | null }

/** "Yes, I'll attend" presses checked against the scheduler sheet, per webinar tag. */
const webinarYesRoutes: FastifyPluginAsyncZod = async (app) => {
  const T = ['webinar-yes'];
  const read = app.requireUser(['admin', 'manager', 'agent']);
  const manage = app.requireUser(['admin', 'manager']);

  app.get('/webinar-yes', { preHandler: read, schema: { tags: T, summary: 'Presses per webinar tag and who is missing from the sheet', querystring: yesReportQuery, response: { 200: yesReportResponse } } }, async (req) => {
    const settings = await loadYesSettings(app);
    const tags = (await app.db.execute(sql`
      select webinar_tag as tag, count(*)::int as pressed, count(*) filter (where status = 'in_sheet')::int as in_sheet, count(*) filter (where status = 'missing')::int as missing,
             count(*) filter (where status = 'sent')::int as sent, count(*) filter (where status = 'failed')::int as failed, max(pressed_at) as last_press
      from webinar_yes_checks where status <> 'misfiled' group by 1 order by max(pressed_at) desc limit 10`)).rows as { tag: string; pressed: number; in_sheet: number; missing: number; sent: number; failed: number; last_press: string }[];
    const tag = req.query.tag ?? tags[0]?.tag ?? null;
    const rows = tag ? (await app.db.execute(sql`
      select w.*, c.name, c.email, (c.suppressed_at is not null) as unsubscribed, k.display_phone as waba from webinar_yes_checks w left join contacts c on c.id = w.contact_id left join whatsapp_connections k on k.id = w.connection_id
      where w.webinar_tag = ${tag} and w.status <> 'misfiled' and (${req.query.all ?? false} or w.status <> 'in_sheet') order by w.pressed_at`)).rows as unknown as Row[] : [];
    return {
      mode: settings.mode, webhookSet: Boolean(settings.webhookUrl), lastRun: settings.lastRun ?? null,
      tags: tags.map((t) => ({ tag: t.tag, pressed: t.pressed, inSheet: t.in_sheet, missing: t.missing, sent: t.sent, failed: t.failed, lastPress: new Date(t.last_press) })),
      tag,
      rows: rows.map((r) => ({
        id: r.id, mobile: r.phone_e164, name: r.name, email: r.email, button: r.button, pressedAt: new Date(r.pressed_at), status: r.status as 'in_sheet' | 'missing' | 'sent' | 'failed',
        unsubscribed: r.unsubscribed, firstMissingAt: r.first_missing_at ? new Date(r.first_missing_at) : null, sentAt: r.sent_at ? new Date(r.sent_at) : null,
        attempts: r.attempts, lastError: r.last_error, responseStatus: r.response_status, wabaNumber: r.waba,
      })),
    };
  });

  app.post('/webinar-yes/run', { preHandler: manage, schema: { tags: T, summary: 'Check now instead of waiting for the next run (every minute)', response: { 200: yesReportResponse.pick({ lastRun: true }) } } }, async (req) => {
    try {
      const r = await runYesCheck(app);
      const before = await loadYesSettings(app);
      const delivery = before.mode === 'send' && before.webhookUrl ? await sendMissing(app, before.webhookUrl, { windows: r.tags }) : null;
      const s = await saveYesSettings(app, { lastRun: { at: r.checkedAt, ok: true, error: null, tags: r.tags, delivery } });
      await audit(app.db, req, { action: 'webinar_yes.run', entityType: 'integration_settings', entityId: 'webinar_yes_sync', changes: { after: { tags: r.tags } } });
      return { lastRun: s.lastRun ?? null };
    } catch (err) {
      await saveYesSettings(app, { lastRun: { at: new Date().toISOString(), ok: false, error: (err as Error).message.slice(0, 500), tags: [] } });
      throw badRequest(`The check failed: ${(err as Error).message.slice(0, 300)}`);
    }
  });

  app.post('/webinar-yes/send', { preHandler: manage, schema: { tags: T, summary: 'Send chosen rows (or everyone confirmed missing) to the registration webhook now', body: yesSendBody, response: { 200: yesSendResponse } } }, async (req) => {
    const s = await loadYesSettings(app);
    if (!s.webhookUrl) throw badRequest('Add the registration webhook address first');
    // "Send all missing" uses the windows of the last check, like the automatic send.
    const windows = (s.lastRun?.tags ?? []) as SendWindow[];
    const out = await sendMissing(app, s.webhookUrl, req.body.ids ? { ids: req.body.ids } : { windows });
    await audit(app.db, req, { action: 'webinar_yes.send', entityType: 'integration_settings', entityId: 'webinar_yes_sync', changes: { after: { ...out, rows: req.body.ids?.length ?? 'all missing' } } });
    return out;
  });

  app.get('/webinar-yes/settings', { preHandler: manage, schema: { tags: T, response: { 200: yesSettingsDto } } }, async () => {
    const s = await loadYesSettings(app);
    return { enabled: s.enabled, mode: s.mode, spreadsheetId: s.spreadsheetId, leadsTab: s.leadsTab, currentTab: s.currentTab, futureTab: s.futureTab, webhookUrl: s.webhookUrl };
  });

  app.put('/webinar-yes/settings', { preHandler: app.requireUser(['admin']), schema: { tags: T, body: yesSettingsBody, response: { 200: yesSettingsDto } } }, async (req) => {
    const before = await loadYesSettings(app);
    const next = { ...before, ...req.body };
    if (next.mode === 'send' && !next.webhookUrl) throw badRequest('Add the registration webhook URL before switching to send');
    const s = await saveYesSettings(app, req.body);
    await audit(app.db, req, { action: 'webinar_yes.settings', entityType: 'integration_settings', entityId: 'webinar_yes_sync', changes: { before: { mode: before.mode, enabled: before.enabled, webhookSet: Boolean(before.webhookUrl) }, after: { mode: s.mode, enabled: s.enabled, webhookSet: Boolean(s.webhookUrl) } } });
    return { enabled: s.enabled, mode: s.mode, spreadsheetId: s.spreadsheetId, leadsTab: s.leadsTab, currentTab: s.currentTab, futureTab: s.futureTab, webhookUrl: s.webhookUrl };
  });
};
export default webinarYesRoutes;
