import { readdir, readFile, writeFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import MCR from 'monocart-coverage-reports';
import ts from 'typescript';

// Entire source files changed in this phase, including uncovered functions and branches.
const phaseFiles = [
  'apps/web/src/journeys/taskNavigation.ts',
  'apps/runner/src/pages/sitemap.ts',
  'apps/web/src/journeys/LiveIntegrations.tsx', 'apps/web/src/catalog/AuditLog.tsx',
  'apps/runner/src/visual.ts', 'apps/web/src/catalog/notifications.ts', 'apps/web/src/catalog/ToastHost.tsx', 'apps/web/src/catalog/EnvironmentCard.tsx',
  'apps/api/src/journeys/routes.ts', 'apps/api/src/journeys/evidence.ts', 'apps/api/src/journeys/store.ts', 'apps/api/src/journeys/schedules.ts',
  'apps/api/src/quality/gates.ts', 'apps/api/src/quality/reports.ts', 'apps/web/src/catalog/client.ts',
  'apps/runner/src/community-render.ts', 'apps/runner/src/accessibility.ts', 'apps/runner/src/console.ts', 'apps/runner/src/link-probe.ts', 'apps/web/src/journeys/InspectionUI.tsx',
  'scripts/prepare-delivery.mjs',
  'packages/contracts/src/contributions.ts','apps/api/src/contributions/service.ts','apps/api/src/contributions/routes.ts','apps/api/src/contributions/provider.ts','apps/web/src/contributions/LiveContributions.tsx',
  'packages/contracts/src/pages.ts','apps/api/src/pages/service.ts','apps/api/src/pages/routes.ts','apps/api/src/pages/maintenance.ts','apps/runner/src/pages.ts','apps/web/src/journeys/LivePages.tsx','apps/web/src/journeys/PageProbeResultDialog.tsx','apps/web/src/journeys/PageDiscoveryDialog.tsx',
  'apps/api/src/monitoring/state.ts', 'apps/api/src/monitoring/service.ts', 'apps/api/src/monitoring/routes.ts',
  'packages/contracts/src/monitoring.ts', 'apps/runner/src/retry.ts', 'apps/web/src/journeys/LiveMonitors.tsx',
  'apps/api/src/journeys/compiler.ts', 'apps/api/src/journeys/runs.ts', 'apps/api/src/seed-community.ts', 'apps/api/src/seed.ts',
  'apps/runner/src/browser.ts', 'apps/runner/src/evidence.ts', 'apps/runner/src/store.ts',
  'apps/web/src/journeys/creationSource.ts', 'apps/web/src/journeys/JourneyCreationPage.tsx',
  'apps/web/src/journeys/LiveRuns.tsx', 'packages/contracts/src/community.ts', 'packages/contracts/src/journeys.ts',
  'packages/contracts/src/index.ts',
  'apps/web/src/main.tsx', 'apps/web/src/catalog/LiveWorkspace.tsx', 'apps/web/src/catalog/ActiveEnvironments.tsx',
  'apps/web/src/preview/PreviewAuth.tsx', 'apps/web/src/preview/OpenKylinPreview.jsx',
  'apps/api/src/quality/dashboard.ts', 'apps/web/src/quality/DashboardPanels.tsx',
  'apps/api/src/migration-status.ts',
  'apps/runner/src/readonly-assets.ts', 'apps/web/src/journeys/JourneyDetails.tsx',
  'apps/runner/src/readonly-graphql.ts',
  'apps/web/src/journeys/RunMatrixFields.tsx', 'apps/web/src/evidence/LiveEvidence.tsx', 'apps/web/src/evidence/assessment.ts',
];
const roots = ['apps/api', 'apps/runner', 'apps/web', 'packages/contracts','scripts'];
const sourcePattern = /(?:^|\/)((?:apps\/(?:api|runner|web)|packages\/contracts)\/src\/[^?#]+\.(?:tsx?|jsx?))$/;
const collectPath = (path) => {const normalized=path.replaceAll('\\','/');return normalized.match(sourcePattern)?.[1]??(normalized.endsWith('/scripts/prepare-delivery.mjs')||normalized==='scripts/prepare-delivery.mjs'?'scripts/prepare-delivery.mjs':undefined);};

function mappedSource(path, { url, distFile }) {
  const mapped = collectPath(path) ?? collectPath(url ?? '');
  if (mapped) return mapped;
  const browserModule = collectPath(distFile ?? '');
  // Vite emits relative, single-source maps whose source name is the module basename.
  return browserModule?.startsWith('apps/web/') && basename(browserModule) === basename(path) ? browserModule : path;
}

function summarize(files) {
  return Object.fromEntries(['lines', 'branches', 'functions'].map((metric) => {
    let total = 0;
    let covered = 0;
    for (const { summary } of files) {
      total += summary[metric]?.total ?? 0;
      covered += summary[metric]?.covered ?? 0;
    }
    return [metric, { covered, total, pct: total ? Math.round(covered / total * 10000) / 100 : null }];
  }));
}

export async function reportCoverage(output, rawDir, strict, target = 'phase') {
  const report = MCR({
    name: 'openKylin · W13–W16', outputDir: join(output, 'coverage'), cleanCache: true,
    reports: ['v8', 'lcov', 'json-summary'],
    entryFilter: ({ url }) => /(?:apps\/(?:api|runner)\/dist|packages\/contracts\/dist|apps\/web\/src)\/.*\.(?:tsx?|jsx?)$/.test(url)||url.endsWith('/scripts/prepare-delivery.mjs'),
    sourcePath: mappedSource,
    sourceFilter: (path) => Boolean(collectPath(path)),
    all: {
      dir: roots.map((path) => path + '/src'), filter: (path) => Boolean(collectPath(path)) && !path.endsWith('.d.ts'),
      transformer(entry) {
        const { outputText, sourceMapText } = ts.transpileModule(entry.source, { fileName: basename(entry.url),
          compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX,
            sourceMap: true, inlineSources: true } });
        const map = JSON.parse(sourceMapText);
        map.sources = [entry.url];
        entry.source = outputText;
        entry.sourceMap = map;
      },
    },
  });
  await report.addFromDir(rawDir);
  const browserDir = join(output, 'browser-coverage');
  for (const file of await readdir(browserDir)) {
    await report.add(JSON.parse(await readFile(join(browserDir, file), 'utf8')));
  }
  const generated = await report.generate();
  const files = generated.files.filter(({ sourcePath }) => collectPath(sourcePath));
  const phase = files.filter(({ sourcePath }) => phaseFiles.includes(collectPath(sourcePath)));
  const absent = phaseFiles.filter((path) => !phase.some(({ sourcePath }) => collectPath(sourcePath) === path));
  if (absent.length) throw new Error('Coverage omitted phase source files: ' + absent.join(', '));
  const result = {
    a3: summarize(files.filter(({sourcePath})=>/(?:\/contributions(?:\/|\.ts$)|\/LiveContributions\.tsx$|scripts\/prepare-delivery\.mjs$)/.test(collectPath(sourcePath)))),
    a2: summarize(files.filter(({ sourcePath }) => /(?:\/pages(?:\/|\.ts$)|\/LivePages\.tsx$|\/PageProbeResultDialog\.tsx$|\/PageDiscoveryDialog\.tsx$)/.test(collectPath(sourcePath)))),
    a1: summarize(files.filter(({ sourcePath }) => /(?:\/monitoring\/|\/monitoring\.ts$|\/retry\.ts$|\/LiveMonitors\.tsx$)/.test(collectPath(sourcePath)))),
    platform: summarize(files),
    phase: summarize(phase),
    packages: Object.fromEntries(roots.map((root) => [root, summarize(files.filter(({ sourcePath }) => collectPath(sourcePath).startsWith(root + '/')))])),
    phaseFiles: Object.fromEntries(phase.map((file) => [collectPath(file.sourcePath), summarize([file])])),
    targetLinePercent: 80,
  };
  const targetMet = result[target].lines.pct !== null && result[target].lines.covered * 100 >= result[target].lines.total * result.targetLinePercent;
  await writeFile(join(output, 'coverage-summary.json'), JSON.stringify({ ...result, target, targetMet }, null, 2) + '\n');
  console.log('W13–W16 phase coverage %', JSON.stringify(result.phase));
  console.log('A1 new module coverage %', JSON.stringify(result.a1));
  console.log('A2 new module coverage %', JSON.stringify(result.a2));
  console.log('A3 new module coverage %', JSON.stringify(result.a3));
  if (strict && !targetMet) throw new Error('The phase line coverage is below 80%');
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  if (process.argv.length !== 3) throw new Error('Pass the directory containing raw-coverage and browser-coverage');
  const output = resolve(process.argv[2]);
  await reportCoverage(output, join(output, 'raw-coverage'), true);
}
