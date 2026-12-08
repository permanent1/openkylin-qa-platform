export const retryDelayMs = (retryIndex: number) => retryIndex === 0 ? 2000 : 5000;
export const transientHttp = (status: number) => [502, 503, 504].includes(status);
export function retryAfterMs(value: string | undefined, now = Date.now()) {
  if (!value) return 30 * 60 * 1000;
  const delay = /^\d+$/.test(value) ? Number(value) * 1000 : Date.parse(value) - now;
  return Number.isFinite(delay) && delay > 0 ? Math.min(delay, 7 * 24 * 60 * 60 * 1000) : 30 * 60 * 1000;
}
