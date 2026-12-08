import type { HealthDependencies } from '@openkylin/contracts';
import { Redis } from 'ioredis';
import { Pool } from 'pg';
import type { ApiConfig } from './config.js';
import { currentMigration } from './migration-status.js';
import { checkBucket, createStorageClient } from './storage.js';

const timeoutMs = 2000;

export type HealthProbes = Record<keyof HealthDependencies, () => Promise<void>>;

export function createDependencies(config: ApiConfig) {
  const database = new Pool({
    connectionString: config.databaseUrl,
    connectionTimeoutMillis: timeoutMs,
    query_timeout: timeoutMs,
    statement_timeout: timeoutMs,
    max: 5,
  });
  // Idle connections can fail between requests. The next probe will acquire a new connection.
  database.on('error', () => {});
  const storage = createStorageClient(config.storage);

  const probes: HealthProbes = {
    async postgres() {
      const result = await database.query('SELECT 1 FROM schema_migrations WHERE id = $1', [currentMigration]);
      if (result.rowCount !== 1) throw new Error('Required database migration is missing');
    },
    async redis() {
      const client = new Redis(config.redisUrl, {
        lazyConnect: true,
        enableReadyCheck: false,
        enableOfflineQueue: false,
        connectTimeout: timeoutMs,
        commandTimeout: timeoutMs,
        retryStrategy: () => null,
      });
      try {
        await client.connect();
        if (await client.ping() !== 'PONG') throw new Error('Redis did not confirm PING');
      } finally {
        client.disconnect();
      }
    },
    minio: () => checkBucket(storage, config.storage.bucket),
  };

  return {
    database,
    evidenceStorage: { client: storage, bucket: config.storage.bucket },
    probes,
    async close() {
      storage.destroy();
      await database.end();
    },
  };
}
