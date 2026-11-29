import { buildApp } from './app.js';

const app = await buildApp();
const port = app.config.PORT;
try {
  await app.listen({ port, host: '0.0.0.0' });
} catch (err) {
  app.log.error(err);
  process.exit(1);
}
for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, async () => { app.log.info({ sig }, 'shutting down'); await app.close(); process.exit(0); });
}
