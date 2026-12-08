import { Type, type Static } from '@sinclair/typebox';
import { idSchema } from './catalog.js';
export const monitorInput = Type.Object({
  name: Type.String({ minLength: 1, maxLength: 100, pattern: '\\S' }),
  environmentId: idSchema, journeyVersionId: idSchema, enabled: Type.Boolean(),
  intervalMinutes: Type.Integer({ minimum: 30, maximum: 10080 }),
  maxRetries: Type.Integer({ minimum: 0, maximum: 2 }),
  failureThreshold: Type.Integer({ minimum: 1, maximum: 10 }),
  recoveryThreshold: Type.Integer({ minimum: 1, maximum: 10 }),
}, { additionalProperties: false });
export const monitorPatch = Type.Partial(Type.Omit(monitorInput, ['environmentId', 'journeyVersionId']), { additionalProperties: false, minProperties: 1 });
export type MonitorInput = Static<typeof monitorInput>;
export type MonitorState = 'UNKNOWN' | 'HEALTHY' | 'SUSPECT' | 'DOWN' | 'RECOVERING';
export type MonitorPolicy = MonitorInput & { id: string; revision: number; state: MonitorState; failureStreak: number;
  recoveryStreak: number; nextRunAt: string | null; lastError: string | null; lastBatchId: string | null; lastObservedAt: string | null };
export type MonitorIncident = { id: string; policyId: string; policyName: string; status: 'SUSPECT' | 'CONFIRMED' | 'RECOVERING' | 'RESOLVED';
  firstSeenAt: string; confirmedAt: string | null; resolvedAt: string | null; attribution: string; lastReason: string | null };
export type MonitorObservation = { id: string; policyId: string; batchId: string; incidentId: string | null; outcome: string;
  reason: string | null; attribution: string | null; observedAt: string | null; config: MonitorInput; runIds: string[] };
