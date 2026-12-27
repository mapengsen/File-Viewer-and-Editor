import { copyFile, mkdir } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build as bundle } from 'esbuild';
import { build as buildWebview } from 'vite';
import { buildCodeMirrorLanguageChunks } from './vditor/build-cm-langs.mjs';

const root = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const output = join(root, 'out');
const optionalLibraries = ['vscode-html-to-docx', 'highlight.js', 'pdf-lib', 'katex', 'puppeteer-core', 'jszip'];
const nodeOptions = { bundle: true, format: 'cjs', platform: 'node', target: 'node18', minify: true };
const tomlFormatter = '@wasm-fmt/taplo_fmt/node';
const lazyChunks = {
    markdownExport: 'src/service/markdown/markdown-pdf.js',
    archiveHandlers: 'src/provider/compress/archiveHandlers.ts',
    languageProviders: 'src/provider/languageProviders.ts',
};
const lazyChunkExternals = Object.keys(lazyChunks).map(name => `./${name}.js`);

async function copyFileTo(from, to) {
    await mkdir(dirname(to), { recursive: true });
    await copyFile(from, to);
}

const assets = [
    ['template/styles/markdown.css', 'styles/markdown.css'],
    ['template/styles/markdown-pdf.css', 'styles/markdown-pdf.css'],
    ['template/styles/arduino-light.css', 'styles/arduino-light.css'],
    ['template/template/template.html', 'template/template.html'],
    ['node_modules/node-unrar-js/dist/js/unrar.wasm', 'unrar.wasm'],
    ['node_modules/7z-wasm/7zz.wasm', '7zz.wasm'],
];

const tomlFormatterDir = dirname(require.resolve(tomlFormatter));
const tomlFormatterAssets = ['package.json', 'taplo_fmt_node.js', 'taplo_fmt_bg.js', 'taplo_fmt_bg.wasm'];

const viteBinary = join(root, 'node_modules', 'vite', 'bin', 'vite.js');
const markdown = spawnSync(process.execPath, [viteBinary, 'build', '--mode', 'production'], {
    cwd: join(root, 'vditor'), stdio: 'inherit',
});
if (markdown.status !== 0) throw markdown.error ?? new Error('Markdown webview build failed');

await Promise.all([
    buildCodeMirrorLanguageChunks(),
    bundle({
        bundle: true,
        format: 'iife',
        platform: 'browser',
        target: 'es2020',
        minify: true,
        absWorkingDir: root,
        entryPoints: ['resource/markdown/index.js'],
        outfile: join(root, 'resource/markdown/dist/bootstrap.min.js'),
    }),
    buildWebview({ root, configFile: join(root, 'vite.config.ts'), mode: 'production' }),
    bundle({
        ...nodeOptions, absWorkingDir: root, entryPoints: ['src/extension.ts'],
        outfile: join(output, 'extension.js'),
        external: ['vscode', '../../src/file-refresh.js', tomlFormatter, ...lazyChunkExternals, ...optionalLibraries],
    }),
    bundle({
        ...nodeOptions, absWorkingDir: root, entryPoints: lazyChunks,
        outdir: output,
        external: ['vscode', ...optionalLibraries],
    }),
    bundle({
        ...nodeOptions, absWorkingDir: root, minify: true,
        entryPoints: Object.fromEntries(optionalLibraries.map(name => [name, require.resolve(name)])),
        outdir: join(output, 'node_modules'),
    }),
    ...assets.map(([from, to]) => copyFileTo(join(root, from), join(output, to))),
    ...tomlFormatterAssets.map(file => copyFileTo(
        join(tomlFormatterDir, file), join(output, 'node_modules', '@wasm-fmt', 'taplo_fmt', file),
    )),
]);
