import { Type } from '@sinclair/typebox';
import type { Static, TSchema } from '@sinclair/typebox';
export * from './catalog.js';
export * from './journeys.js';
export * from './evidence.js';
export * from './dashboard.js';
export * from './community.js';
export * from './quality.js';
export * from './monitoring.js';
export * from './pages.js';
export * from './contributions.js';
export * from './execution-tokens.js';

export const API_V1_PREFIX = '/api/v1';

const DependencyState = Type.Union([Type.Literal('up'), Type.Literal('down')]);
const DependenciesSchema = Type.Object({
  postgres: DependencyState,
  redis: DependencyState,
  minio: DependencyState,
}, { additionalProperties: false });

export function dataResponse<T extends TSchema>(data: T) {
  return Type.Object({ data }, { additionalProperties: false });
}

const ErrorFields = {
  code: Type.String(),
  message: Type.String(),
  requestId: Type.String(),
};

export const ApiErrorSchema = Type.Object({
  error: Type.Object({ ...ErrorFields, details: Type.Optional(Type.Unknown()) }, { additionalProperties: false }),
}, { additionalProperties: false });

export const HealthLiveSchema = dataResponse(Type.Object({ status: Type.Literal('alive') }, { additionalProperties: false }));
export const HealthReadySchema = dataResponse(Type.Object({
  status: Type.Literal('ready'),
  dependencies: DependenciesSchema,
}, { additionalProperties: false }));
export const HealthNotReadySchema = Type.Object({
  error: Type.Object({
    ...ErrorFields,
    code: Type.Literal('DEPENDENCIES_NOT_READY'),
    details: Type.Object({ dependencies: DependenciesSchema }, { additionalProperties: false }),
  }, { additionalProperties: false }),
}, { additionalProperties: false });

export type ApiError = Static<typeof ApiErrorSchema>;
export type HealthLive = Static<typeof HealthLiveSchema>;
export type HealthReady = Static<typeof HealthReadySchema>;
export type HealthNotReady = Static<typeof HealthNotReadySchema>;
export type HealthDependencies = Static<typeof DependenciesSchema>;
