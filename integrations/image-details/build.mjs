import { build } from 'esbuild';

const nodeOptions = {
    bundle: true,
    format: 'cjs',
    platform: 'node',
    target: 'node18',
    minify: true,
};

await Promise.all([
    build({
        ...nodeOptions,
        entryPoints: ['src/extension.ts'],
        outfile: 'dist/extension.js',
        external: ['vscode', '../../src/file-refresh.js', './imageResize.js', './utils/imageInspection.js'],
    }),
    build({
        ...nodeOptions,
        entryPoints: ['src/utils/imageResize.ts'],
        outfile: 'dist/imageResize.js',
    }),
    build({
        ...nodeOptions,
        entryPoints: ['src/utils/imageInspection.ts'],
        outfile: 'dist/utils/imageInspection.js',
    }),
    build({
        entryPoints: ['src/preview.ts'],
        bundle: true,
        platform: 'browser',
        target: 'chrome120',
        minify: true,
        outfile: 'dist/preview.js',
    }),
]);
