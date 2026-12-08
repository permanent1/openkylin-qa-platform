import { randomUUID } from 'node:crypto';
import swagger from '@fastify/swagger';
import {
  API_V1_PREFIX, ApiErrorSchema, HealthLiveSchema, HealthNotReadySchema, HealthReadySchema,
} from '@openkylin/contracts';
import type { ApiError, HealthDependencies, HealthLive, HealthNotReady, HealthReady } from '@openkylin/contracts';
import Fastify from 'fastify';
import type { HealthProbes } from './dependencies.js';
import { HttpError } from './catalog/database.js';
import { registerCatalog } from './catalog/routes.js';
import type { CatalogOptions } from './catalog/routes.js';
import { registerJourneyRoutes } from './journeys/routes.js';
import { registerEvidenceRoutes } from './journeys/evidence.js';
import type { EvidenceObjects } from './journeys/evidence.js';
import { registerGateRoutes } from './quality/gates.js';
import { registerReportRoutes } from './quality/reports.js';
import { registerDashboardRoutes } from './quality/dashboard.js';
import { registerMonitorRoutes } from './monitoring/routes.js';
import { registerPageRoutes } from './pages/routes.js';
import { registerContributionRoutes } from './contributions/routes.js';
import type { ContributionVerifier } from './contributions/provider.js';

async function dependencyStatus(probe: () => Promise<void>) {
  try {
    await probe();
    return 'up';
  } catch {
    return 'down';
  }
}

export async function buildApp({ probes, close, logger = false, catalog, fixtureOrigins, queueTimeoutMs, evidenceStorage, contributionVerifier }: {
  probes: HealthProbes;
  close?: () => Promise<void>;
  logger?: boolean;
  catalog?: CatalogOptions;
  fixtureOrigins?: readonly string[];
  queueTimeoutMs?: number;
  evidenceStorage?: EvidenceObjects;
  contributionVerifier?: ContributionVerifier;
}) {
  const app = Fastify({
    logger, requestIdHeader: false, genReqId: () => randomUUID(),
    ajv: { customOptions: { removeAdditional: false } },
  });
  if (close) app.addHook('onClose', close);
  await app.register(swagger, { openapi: { info: { title: 'openKylin 质量观测台 API', version: '1.0.0' } } });

  app.setNotFoundHandler((request, reply) => {
    reply.code(404).send({
      error: { code: 'NOT_FOUND', message: '请求的资源不存在', requestId: request.id },
    } satisfies ApiError);
  });
  app.setErrorHandler((error, request, reply) => {
    if (error instanceof HttpError) {
      return reply.code(error.statusCode).send({
        error: { code: error.code, message: error.message, requestId: request.id, details: error.details },
      });
    }
    const code = error && typeof error === 'object' && 'code' in error ? error.code : null;
    if (code === '23505') return reply.code(409).send({
      error: { code: 'DUPLICATE_RESOURCE', message: '标识、名称或来源已被使用', requestId: request.id },
    });
    if (['ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', '57P01', '42P01'].includes(String(code))) return reply.code(503).send({
      error: { code: 'DATABASE_UNAVAILABLE', message: '数据库暂未就绪，请稍后重试', requestId: request.id },
    });
    const status = error && typeof error === 'object' && 'statusCode' in error ? Number(error.statusCode) : 500;
    const clientError = status >= 400 && status < 500;
    if (!clientError) request.log.error({ requestId: request.id }, 'Request failed');
    reply.code(clientError ? status : 500).send({
      error: {
        code: clientError ? 'INVALID_REQUEST' : 'INTERNAL_ERROR',
        message: clientError ? '请求格式无效' : '服务器暂时无法处理请求',
        requestId: request.id,
      },
    } satisfies ApiError);
  });

  app.get<{ Reply: HealthLive }>(`${API_V1_PREFIX}/health/live`, {
    schema: { summary: '进程存活检查', tags: ['Health'], response: { 200: HealthLiveSchema, 500: ApiErrorSchema } },
  }, async (_request, reply) => {
    reply.header('Cache-Control', 'no-store');
    return { data: { status: 'alive' } };
  });

  app.get<{ Reply: { 200: HealthReady; 503: HealthNotReady } }>(`${API_V1_PREFIX}/health/ready`, {
    schema: {
      summary: '服务依赖就绪检查',
      tags: ['Health'],
      response: { 200: HealthReadySchema, 503: HealthNotReadySchema, 500: ApiErrorSchema },
    },
  }, async (request, reply) => {
    const [postgres, redis, minio] = await Promise.all([
      dependencyStatus(probes.postgres),
      dependencyStatus(probes.redis),
      dependencyStatus(probes.minio),
    ]);
    const dependencies: HealthDependencies = { postgres, redis, minio };
    reply.header('Cache-Control', 'no-store');
    if (postgres === 'up' && redis === 'up' && minio === 'up') {
      return reply.code(200).send({ data: { status: 'ready', dependencies } });
    }
    return reply.code(503).send({
      error: {
        code: 'DEPENDENCIES_NOT_READY',
        message: '服务依赖尚未就绪',
        requestId: request.id,
        details: { dependencies },
      },
    });
  });

  app.get(`${API_V1_PREFIX}/openapi.json`, { schema: { hide: true } }, async () => app.swagger());
  if (catalog) {
    registerCatalog(app, catalog);
    registerContributionRoutes(app, catalog, contributionVerifier);
    if (fixtureOrigins) registerJourneyRoutes(app, catalog, fixtureOrigins, queueTimeoutMs);
    if (fixtureOrigins) registerMonitorRoutes(app, catalog, fixtureOrigins, queueTimeoutMs);
    if (fixtureOrigins) registerPageRoutes(app, catalog, fixtureOrigins);
    if (evidenceStorage) registerEvidenceRoutes(app, catalog, evidenceStorage);
    registerGateRoutes(app, catalog);
    registerReportRoutes(app, catalog);
    registerDashboardRoutes(app, catalog);
  }
  return app;
}
