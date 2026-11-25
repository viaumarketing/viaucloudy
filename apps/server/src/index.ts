import { mkdir } from 'node:fs/promises';
import { buildApp } from './app';
import { loadConfig } from './config';
import { createDb } from './db/client';
import { runMigrations } from './db/migrate';

async function main() {
  const config = loadConfig();
  await mkdir(config.configDir, { recursive: true });
  await mkdir(config.transcodeDir, { recursive: true });

  const dbHandle = createDb(config.databaseUrl);
  await runMigrations(dbHandle.db);

  const app = await buildApp({ config, db: dbHandle });
  await app.ready();
  await app.services.jobs.start();
  await app.listen({ host: config.host, port: config.port });

  const shutdown = async (signal: string) => {
    app.log.info({ signal }, 'shutting down');
    try {
      await app.close();
      await dbHandle.close();
    } finally {
      process.exit(0);
    }
  };
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
