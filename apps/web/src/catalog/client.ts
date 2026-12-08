import type { ApiError } from '@openkylin/contracts';
import { mutationMessage, notify } from './notifications';

const rawBase = import.meta.env.BASE_URL || '/';
export const appBase = rawBase.endsWith('/') ? rawBase : rawBase + '/';
export const apiBase = (appBase === '/' ? '' : appBase.slice(0, -1)) + '/api/v1';

export class ApiFailure extends Error {
  constructor(readonly status: number, message: string, readonly details?: unknown) {
    super(message);
  }
}

type RequestOptions = {
  method?: string; body?: object; csrf?: string; revision?: number; signal?: AbortSignal;
  firstWrite?: boolean; idempotencyKey?: string;
  executionToken?: string;
};

async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const mutation = options.method && options.method !== 'GET';
  try {
  const headers = new Headers({ Accept: 'application/json' });
  if (options.body) headers.set('Content-Type', 'application/json');
  if (options.csrf) headers.set('X-CSRF-Token', options.csrf);
  if (options.revision) headers.set('If-Match', `"r${options.revision}"`);
  if (options.firstWrite) headers.set('If-None-Match', '*');
  if (options.idempotencyKey) headers.set('Idempotency-Key', options.idempotencyKey);
  if (options.executionToken) headers.set('Authorization', 'Bearer ' + options.executionToken);
  const response = await fetch(apiBase + path, {
    headers, method: options.method, signal: options.signal, cache: 'no-store',
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  if (response.status === 204) {
    if (mutation) notify(mutationMessage(path, options.method!));
    return undefined as T;
  }
  const payload = await response.json().catch(() => null) as T | ApiError | null;
  if (!response.ok) {
    const error = payload && typeof payload === 'object' && 'error' in payload ? (payload as ApiError).error : null;
    throw new ApiFailure(response.status, error?.message ?? 'API 暂不可用，请检查本地服务', error?.details);
  }
  if (!payload || typeof payload !== 'object' || !('data' in payload)) throw new ApiFailure(503, 'API 返回格式无效');
  if (mutation && !path.endsWith('/preview')) {
    const data = (payload as { data: { valid?: boolean; validation?: { valid: boolean } } }).data;
    const valid = data?.valid ?? data?.validation?.valid;
    notify(valid === false ? '校验未通过，请检查页面中的问题' : mutationMessage(path, options.method!), valid === false ? 'error' : 'success');
  }
  return payload as T;
  } catch (error) {
    if (mutation && !options.signal?.aborted) notify(errorMessage(error), 'error');
    throw error;
  }
}

export async function getResource<T>(path: string, signal?: AbortSignal) {
  return (await request<{ data: T }>(path, { signal })).data;
}

export async function getAll<T>(path: string, signal?: AbortSignal) {
  const data: T[] = [];
  let cursor: string | null = null;
  do {
    const suffix = cursor ? (path.includes('?') ? '&' : '?') + 'cursor=' + encodeURIComponent(cursor) : '';
    const page: { data: T[]; page: { nextCursor: string | null } } = await request(path + suffix, { signal });
    data.push(...page.data);
    cursor = page.page.nextCursor;
  } while (cursor);
  return data;
}

export async function saveResource<T>(path: string, csrf: string, body: object, revision?: number) {
  return (await request<{ data: T }>(path, { method: revision === undefined ? 'POST' : 'PATCH', csrf, body, revision })).data;
}

export async function writeResource<T>(path: string, options: RequestOptions & { method: 'POST' | 'PUT' | 'PATCH' | 'DELETE'; csrf: string; body?: object }) {
  return (await request<{ data: T }>(path, options)).data;
}

export async function signIn(username: string, password: string) {
  await request('/auth/login', { method: 'POST', body: { username, password } });
}

export async function signOut(csrf: string) {
  await request('/auth/logout', { method: 'POST', csrf });
}

export const errorMessage = (error: unknown) => error instanceof ApiFailure ? error.message : '无法连接本地服务，请重试。';
