import { copyFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createRequire } from 'node:module';

// Reuse the workspace's existing esbuild installation. Keep each parser in
// a separate file so opening one format never initializes the other parser.
const require = createRequire(new URL('../integrations/office-viewer/package.json', import.meta.url));
const { build } = require('esbuild');
await build({
  entryPoints: ['src/html.js', 'src/pptx.js'],
  outdir: 'out',
  bundle: true,
  platform: 'node',
  target: 'node18',
  format: 'cjs',
  minify: true,
});

const modules = resolve('integrations/office-viewer/node_modules');
await Promise.all([
  build({
    entryPoints: ['src/preview-worker.js'],
    nodePaths: [modules],
    external: ['./html', './pptx', './heic'],
    outfile: 'out/preview-worker.js',
    platform: 'node', target: 'node18', format: 'cjs', bundle: true, minify: true,
  }),
  build({
    entryPoints: [require.resolve('heic-decode')],
    outfile: 'out/heic.js',
    platform: 'node', target: 'node18', format: 'cjs', bundle: true, minify: true,
  }),
  copyFile(resolve(modules, '@hyzyla/pdfium/dist/pdfium.wasm'), 'out/pdfium.wasm'),
]);
