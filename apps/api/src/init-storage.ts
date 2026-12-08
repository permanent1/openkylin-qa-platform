import { readStorageConfig } from './config.js';
import { createStorageClient, initializeBucket } from './storage.js';

async function main() {
  const config = readStorageConfig();
  const client = createStorageClient(config);
  try {
    const created = await initializeBucket(client, config.bucket);
    console.log(created ? 'Created the development evidence bucket.' : 'The evidence bucket is already accessible.');
  } catch (error) {
    const reason = error instanceof Error ? error.name : 'UnknownError';
    throw new Error(`S3 存储桶初始化失败（${reason}），请检查端点、凭据和权限。`);
  } finally {
    client.destroy();
  }
}

main().catch((error: Error) => {
  console.error(error.message);
  process.exitCode = 1;
});
