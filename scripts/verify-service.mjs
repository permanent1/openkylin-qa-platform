import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { takeCoverage } from 'node:v8';

process.on('message', (message) => {
  if (message === 'coverage') {
    takeCoverage();
    process.send?.('coverage-ready');
  }
});

process.argv.splice(1, 1);
await import(pathToFileURL(resolve(process.argv[1])).href);
