import type { ConsoleEntry } from '@openkylin/contracts';

// Keep useful public-site diagnostics, while never persisting credentials or URL queries.
export function redactConsole(value: string): string {
  return value.slice(0, 12000)
    .replace(/\b((?:set-cookie|cookie|authorization)\s*:\s*)[^\r\n]+/gi, '$1[REDACTED]')
    .replace(/https?:\/\/[^\s<>"']+/gi, raw => {
      const url = URL.parse(raw);
      if (!url) return '[URL]';
      url.username = ''; url.password = ''; url.search = ''; url.hash = '';
      return url.href;
    })
    .replace(/\b(?:Bearer|Basic)\s+[\w+/=.~_-]+/gi, '[REDACTED]')
    .replace(/(["']?(?:password|passwd|pwd|secret|token|access_token|refresh_token|authorization|cookie|set-cookie|api[_-]?key)["']?\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s,;}]+)/gi, '$1[REDACTED]')
    .replace(/[\w.+-]+@[\w.-]+\.[a-z]{2,}/gi, '[EMAIL]')
    .replace(/\beyJ[\w-]+\.[\w-]+\.[\w-]+\b/g, '[REDACTED]')
    .slice(0, 3000);
}

export function consoleCategory(message: string): ConsoleEntry['category'] {
  if (/content security policy|violates.*security policy|ERR_BLOCKED_BY_CLIENT|Service Worker registration blocked by Playwright/i.test(message)) return 'policy';
  if (/permissions policy violation|\[Violation\]/i.test(message)) return 'browser';
  return 'website';
}
