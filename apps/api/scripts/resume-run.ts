/** Resumes a batch run whose worker went away mid-reservation. Counts existing members and continues. */
import { buildApp } from '../src/app.js';
import { reserveRun } from '../src/jobs/batch-reserve.js';

const runId = process.argv[2];
if (!runId) throw new Error('usage: resume-run.ts <runId>');
const app = await buildApp({ startBoss: false });
console.log(JSON.stringify(await reserveRun(app, runId)));
await app.close();
