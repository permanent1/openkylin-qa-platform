function required(name: string) {
  const value = process.env[name];
  if (!value?.trim()) throw new Error(`缺少环境变量 ${name}`);
  return value;
}

function requiredUrl(name: string, protocols: readonly string[]) {
  const value = required(name);
  const url = URL.parse(value);
  if (!url || !url.hostname || !protocols.includes(url.protocol)) throw new Error(`${name} 的连接地址无效`);
  return value;
}

export function readDatabaseUrl() {
  return requiredUrl('DATABASE_URL', ['postgres:', 'postgresql:']);
}

export function readStorageConfig() {
  return {
    endpoint: requiredUrl('S3_ENDPOINT', ['http:', 'https:']),
    region: process.env.S3_REGION || 'us-east-1',
    bucket: required('S3_BUCKET'),
    accessKeyId: required('S3_ACCESS_KEY_ID'),
    secretAccessKey: required('S3_SECRET_ACCESS_KEY'),
  };
}

export function readApiConfig() {
  const port = Number(process.env.API_PORT ?? '4300');
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('API_PORT 无效');

  const host = process.env.API_HOST || '127.0.0.1';
  const localAuth = process.env.AUTH_MODE === 'development';
  const appOrigin = process.env.APP_ORIGIN;
  const queueTimeoutMs = Number(process.env.JOURNEY_QUEUE_TIMEOUT_MS ?? '60000');
  if (!Number.isInteger(queueTimeoutMs) || queueTimeoutMs < 1000 || queueTimeoutMs > 3600000) {
    throw new Error('JOURNEY_QUEUE_TIMEOUT_MS 应为 1000 至 3600000 之间的整数');
  }
  if (localAuth && (process.env.NODE_ENV === 'production' || !['127.0.0.1', '::1'].includes(host))) {
    throw new Error('开发登录只能在非生产环境绑定回环地址');
  }
  if (appOrigin && URL.parse(appOrigin)?.origin !== appOrigin) throw new Error('APP_ORIGIN 须为完整 origin');
  return {
    host,
    port,
    localAuth,
    appOrigin,
    queueTimeoutMs,
    databaseUrl: readDatabaseUrl(),
    redisUrl: requiredUrl('REDIS_URL', ['redis:', 'rediss:']),
    storage: readStorageConfig(),
  };
}

export type ApiConfig = ReturnType<typeof readApiConfig>;
export type StorageConfig = ReturnType<typeof readStorageConfig>;
