import { buildApp } from './app';
import { createDb } from './db';
import { migrate } from './db/migrations';
import { loadEnv } from './env';

async function main(): Promise<void> {
  const { env, fatal, warnings } = loadEnv();
  for (const warning of warnings) console.warn(`[config] ${warning}`);
  if (fatal.length > 0) {
    for (const problem of fatal) console.error(`[config] ${problem}`);
    console.error('[config] Refusing to start: fix the configuration above (see .env.example and docs/DEPLOYMENT.md).');
    process.exit(1);
  }

  const db = await createDb({ databaseUrl: env.DATABASE_URL, pgliteDir: env.PGLITE_DIR });
  const applied = await migrate(db);
  if (applied.length > 0) console.info(`[db] applied migrations: ${applied.join(', ')}`);

  const { app } = await buildApp({ env, db });

  let closing = false;
  const shutdown = async (signal: string) => {
    if (closing) return;
    closing = true;
    app.log.info(`received ${signal}, shutting down`);
    try {
      await app.close();
      await db.close();
    } finally {
      process.exit(0);
    }
  };
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));

  await app.listen({ port: env.PORT, host: env.HOST });
  // One plain line a person can read between the structured log lines: this is how to tell that
  // the karaoke server (not just a file server showing the screens) is what answers on this port.
  console.info(`\n[ready] Noraebang server is running: http://localhost:${env.PORT}/  (admin: /admin/ · health check: /api/health)\n`);
}

main().catch((error) => {
  console.error('[fatal]', error);
  process.exit(1);
});
