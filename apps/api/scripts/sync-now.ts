/** Runs a configured sheet source straight away, the same code path the Sync button uses. */
import { buildApp } from '../src/app.js';
import { sheetSyncService } from '../src/modules/sheet-sync/service.js';
import { importHistory, importPayments, importSuppressions } from '../src/modules/sheet-sync/import.js';

const id = process.argv[2];
const app = await buildApp({ startBoss: false });
const svc = sheetSyncService(app);
const sources = (await svc.load()).filter((s) => !id || s.id === id);
for (const s of sources) {
  const r = s.kind === 'history'
    ? await importHistory(app, s.spreadsheetId, s.tab ?? undefined)
    : s.kind === 'suppressions'
      ? await importSuppressions(app, s.spreadsheetId, s.tab!)
      : await importPayments(app, s.spreadsheetId, s.tab!);
  console.log(s.id, JSON.stringify(r));
  await svc.recordResult(s.id, { ...r });
}
await app.close();
