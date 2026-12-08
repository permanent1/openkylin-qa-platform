import { buildApp } from './app.js';
import { readApiConfig } from './config.js';
import { createDependencies } from './dependencies.js';
import { readFixtureOrigins } from '@openkylin/contracts';
import { startExecutionMaintenance } from './journeys/schedules.js';
import { startGateMaintenance } from './quality/gates.js';
import { startMonitorMaintenance } from './monitoring/service.js';
import { startPageMaintenance } from './pages/maintenance.js';

async function main() {
  const config = readApiConfig();
  const dependencies = createDependencies(config);
  const fixtureOrigins = readFixtureOrigins(process.env);
  const app = await buildApp({
    ...dependencies, logger: true,
    catalog: { database: dependencies.database, localAuth: config.localAuth, appOrigin: config.appOrigin },
    fixtureOrigins, queueTimeoutMs: config.queueTimeoutMs,
  });
  app.addHook('preClose', startExecutionMaintenance(dependencies.database, fixtureOrigins, config.queueTimeoutMs,
    () => app.log.error('Execution maintenance deferred')));
  app.addHook('preClose', startGateMaintenance(dependencies.database, () => app.log.error('Gate maintenance deferred')));
  app.addHook('preClose', startMonitorMaintenance(dependencies.database, fixtureOrigins, config.queueTimeoutMs,
    () => app.log.error('Monitor maintenance deferred')));
  app.addHook('preClose',startPageMaintenance(dependencies.database,fixtureOrigins,()=>app.log.error('Page maintenance deferred')));
  const shutdown = () => {
    app.close().catch(() => {
      app.log.error('Failed to shut down the API');
      process.exitCode = 1;
    });
  };
  try {
    await app.listen({ host: config.host, port: config.port });
  } catch (error) {
    await app.close();
    throw error;
  }
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
}

main().catch((error: Error) => {
  console.error(error.message);
  process.exitCode = 1;
});
