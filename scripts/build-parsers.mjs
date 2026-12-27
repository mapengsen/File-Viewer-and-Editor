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
