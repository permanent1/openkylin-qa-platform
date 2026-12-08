import { LineCounter, isMap, isScalar, isSeq, parse, parseDocument } from 'yaml';
import type { RunMatrix } from '@openkylin/contracts';

// Public journeys run one combination, using their declared first combination
// rather than silently replacing a published viewport with 1440×900.
export function readPublicSourceMatrix(source: string): RunMatrix | undefined {
  if (!source || source.length > 65536) return undefined;
  try {
    const matrix = parse(source, { maxAliasCount: 0 })?.runtime?.matrix;
    const browser = matrix?.browsers?.[0], viewport = matrix?.viewports?.[0];
    if (!['chromium', 'firefox', 'webkit'].includes(browser) || !viewport || typeof viewport.id !== 'string' ||
      !Number.isInteger(viewport.width) || viewport.width < 320 || viewport.width > 2560 ||
      !Number.isInteger(viewport.height) || viewport.height < 300 || viewport.height > 2160) return undefined;
    const runnerArch = ['x86_64', 'arm64', 'riscv64'].includes(matrix.runnerArch) ? matrix.runnerArch : undefined;
    return { browsers: [browser], viewports: [{ id: viewport.id, width: viewport.width, height: viewport.height }],
      ...(runnerArch ? { runnerArch } : {}) };
  } catch { return undefined; }
}

export function readSourceNodes(source: string) {
  if (!source || source.length > 65536) return [];
  const lines = new LineCounter();
  const document = parseDocument(source, { lineCounter: lines, strict: true });
  if (document.errors.length) return [];
  const steps = document.get('steps', true);
  if (!isSeq(steps)) return [];
  return steps.items.slice(0, 40).flatMap((step) => {
    if (!isMap(step)) return [];
    const anchor = step.items.find(({ key }) => isScalar(key) && key.value === 'id')?.key;
    const line = lines.linePos((isScalar(anchor) ? anchor.range?.[0] : undefined) ?? step.range?.[0] ?? 0).line;
    const string = (key: string) => {
      const value = step.get(key);
      return typeof value === 'string' ? value : '';
    };
    const id = string('id');
    if (!id) return [];
    return [{
      id, line, name: string('name') || id, action: string('action'), site: string('siteId'), destination: string('destinationSiteId'),
      path: string('path') || string('expectedPathPrefix'), timeout: step.get('timeoutMs'), retries: step.get('maxRetries'),
    }];
  });
}
