import { build } from 'esbuild';

await build({
    entryPoints: ['src/extension.ts'],
    bundle: true,
    format: 'cjs',
    platform: 'node',
    target: 'node18',
    outfile: 'dist/extension.js',
    external: ['vscode', '../../src/file-refresh.js'],
});

await build({
    entryPoints: ['src/preview.ts'],
    bundle: true,
    platform: 'browser',
    target: 'chrome120',
    minify: true,
    outfile: 'dist/preview.js',
});
