import { performance } from 'node:perf_hooks';
import { setTimeout as sleep } from 'node:timers/promises';
import type { APIRequestContext } from 'playwright';

type Options = {
  remaining: () => number; signal: AbortSignal; reserve: (budget: number) => Promise<number | null>;
  log: (method: 'HEAD' | 'GET', started: number, status: number | null, error: string | null) => void;
  timeoutMs?: number;
};

// HEAD failures need a real GET confirmation: some healthy sites implement them differently.
export async function probeReadonlyLink(request: APIRequestContext, target: string, options: Options) {
  let attempts = 0, status: number | null = null;
  for (const method of ['HEAD', 'GET'] as const) {
    const budget = Math.floor(Math.min(options.timeoutMs ?? 2500, options.remaining()));
    if (options.signal.aborted || budget < 100) return { status, attempts, incomplete: true };
    const delay = await options.reserve(budget);
    if (delay === null || delay >= budget - 50) return { status, attempts, incomplete: true };
    await sleep(delay, undefined, { signal: options.signal });
    if (options.signal.aborted) return { status, attempts, incomplete: true };
    const started = performance.now(); let error: string | null = null;
    attempts++; status = null;
    try {
      const response = await request.fetch(target, { method, maxRedirects: 0, maxRetries: 0,
        headers: { cookie: '', authorization: '' }, timeout: Math.max(1, Math.min(budget - delay, options.remaining())), failOnStatusCode: false });
      try { status = response.status(); } finally { await response.dispose(); }
    } catch { error = 'LINK_REQUEST_FAILED'; }
    options.log(method, started, status, error);
    if (status !== null && status < 400 || status === 429) return { status, attempts, incomplete: false };
    if (method === 'HEAD' && options.remaining() > 350) await sleep(200, undefined, { signal: options.signal });
  }
  return { status, attempts, incomplete: false };
}
