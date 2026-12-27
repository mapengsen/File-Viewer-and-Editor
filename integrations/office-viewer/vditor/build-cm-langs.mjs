import { cpSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = dirname(fileURLToPath(import.meta.url));
const distCmDir = resolve(root, 'dist/js/cm-langs');
const resourceCmDir = resolve(root, '../resource/markdown/dist/js/cm-langs');

const RUNTIME_EXTERNALS = new Set([
    '@codemirror/autocomplete',
    '@codemirror/commands',
    '@codemirror/language',
    '@codemirror/state',
    '@codemirror/view',
    '@lezer/common',
    '@lezer/highlight',
    '@lezer/lr',
]);

const runtimeBridgePlugin = {
    name: 'vditor-cm-runtime-bridge',
    setup(buildApi) {
        buildApi.onResolve({ filter: /^@(?:codemirror|lezer)\// }, (args) => {
            if (RUNTIME_EXTERNALS.has(args.path)) {
                return { path: args.path, namespace: 'vditor-cm-runtime' };
            }
            return null;
        });
        buildApi.onLoad({ filter: /.*/, namespace: 'vditor-cm-runtime' }, (args) => ({
            contents: `module.exports = globalThis.__VditorCMRuntime[${JSON.stringify(args.path)}];`,
            loader: 'js',
        }));
    },
};

const CHUNK_SOURCES = {
    javascript: `
        import { javascript } from '@codemirror/lang-javascript';
        globalThis.__VditorCMChunks.javascript = {
            'javascript': () => javascript(),
            'typescript': () => javascript({ typescript: true }),
            'jsx': () => javascript({ jsx: true }),
            'tsx': () => javascript({ jsx: true, typescript: true }),
        };
    `,
    python: `
        import { python } from '@codemirror/lang-python';
        globalThis.__VditorCMChunks.python = {
            'python': () => python(),
        };
    `,
    json: `
        import { json } from '@codemirror/lang-json';
        globalThis.__VditorCMChunks.json = {
            'json': () => json(),
        };
    `,
    html: `
        import { html } from '@codemirror/lang-html';
        import { vue } from '@codemirror/lang-vue';
        import { angular } from '@codemirror/lang-angular';
        globalThis.__VditorCMChunks.html = {
            'html': () => html(),
            'vue': () => vue(),
            'angular template': () => angular(),
        };
    `,
    css: `
        import { css } from '@codemirror/lang-css';
        import { sass } from '@codemirror/lang-sass';
        import { less } from '@codemirror/lang-less';
        globalThis.__VditorCMChunks.css = {
            'css': () => css(),
            'scss': () => sass(),
            'sass': () => sass({ indented: true }),
            'less': () => less(),
        };
    `,
    markdown: `
        import { markdown } from '@codemirror/lang-markdown';
        globalThis.__VditorCMChunks.markdown = {
            'markdown': () => markdown(),
        };
    `,
    cpp: `
        import { cpp } from '@codemirror/lang-cpp';
        globalThis.__VditorCMChunks.cpp = {
            'c': () => cpp(),
            'c++': () => cpp(),
        };
    `,
    java: `
        import { java } from '@codemirror/lang-java';
        globalThis.__VditorCMChunks.java = {
            'java': () => java(),
        };
    `,
    rust: `
        import { rust } from '@codemirror/lang-rust';
        globalThis.__VditorCMChunks.rust = {
            'rust': () => rust(),
        };
    `,
    go: `
        import { go } from '@codemirror/lang-go';
        globalThis.__VditorCMChunks.go = {
            'go': () => go(),
        };
    `,
    sql: `
        import { sql, StandardSQL, MySQL, PostgreSQL, SQLite, MariaSQL, MSSQL, PLSQL } from '@codemirror/lang-sql';
        globalThis.__VditorCMChunks.sql = {
            'sql': () => sql({ dialect: StandardSQL }),
            'mysql': () => sql({ dialect: MySQL }),
            'postgresql': () => sql({ dialect: PostgreSQL }),
            'sqlite': () => sql({ dialect: SQLite }),
            'mariadb sql': () => sql({ dialect: MariaSQL }),
            'ms sql': () => sql({ dialect: MSSQL }),
            'plsql': () => sql({ dialect: PLSQL }),
        };
    `,
    xml: `
        import { xml } from '@codemirror/lang-xml';
        globalThis.__VditorCMChunks.xml = {
            'xml': () => xml(),
        };
    `,
    yaml: `
        import { yaml } from '@codemirror/lang-yaml';
        import { jinja } from '@codemirror/lang-jinja';
        globalThis.__VditorCMChunks.yaml = {
            'yaml': () => yaml(),
            'jinja': () => jinja(),
        };
    `,
    php: `
        import { php } from '@codemirror/lang-php';
        globalThis.__VditorCMChunks.php = {
            'php': () => php(),
        };
    `,
    wast: `
        import { wast } from '@codemirror/lang-wast';
        globalThis.__VditorCMChunks.wast = {
            'webassembly': () => wast(),
        };
    `,
    mermaid: `
        import { mermaid } from 'codemirror-lang-mermaid';
        globalThis.__VditorCMChunks.mermaid = {
            'mermaid': () => mermaid(),
        };
    `,
    latex: `
        import { latex } from 'codemirror-lang-latex';
        globalThis.__VditorCMChunks.latex = {
            'latex': () => latex({ enableAutocomplete: true, enableLinting: false }),
        };
    `,
    shell: `
        import { LanguageSupport, StreamLanguage } from '@codemirror/language';
        import { shell } from '@codemirror/legacy-modes/mode/shell';
        import { dockerFile } from '@codemirror/legacy-modes/mode/dockerfile';
        import { toml } from '@codemirror/legacy-modes/mode/toml';
        import { properties } from '@codemirror/legacy-modes/mode/properties';
        import { diff } from '@codemirror/legacy-modes/mode/diff';
        import { cmake } from '@codemirror/legacy-modes/mode/cmake';
        import { http } from '@codemirror/legacy-modes/mode/http';
        import { powerShell } from '@codemirror/legacy-modes/mode/powershell';
        const legacy = (parser) => new LanguageSupport(StreamLanguage.define(parser));
        globalThis.__VditorCMChunks.shell = {
            'shell': () => legacy(shell),
            'dockerfile': () => legacy(dockerFile),
            'toml': () => legacy(toml),
            'properties files': () => legacy(properties),
            'diff': () => legacy(diff),
            'cmake': () => legacy(cmake),
            'http': () => legacy(http),
            'powershell': () => legacy(powerShell),
        };
    `,
    legacy: `
        import { LanguageSupport, StreamLanguage } from '@codemirror/language';
        import { csharp, dart, kotlin, objectiveC, objectiveCpp, scala } from '@codemirror/legacy-modes/mode/clike';
        import { clojure } from '@codemirror/legacy-modes/mode/clojure';
        import { coffeeScript } from '@codemirror/legacy-modes/mode/coffeescript';
        import { erlang } from '@codemirror/legacy-modes/mode/erlang';
        import { fSharp } from '@codemirror/legacy-modes/mode/mllike';
        import { groovy } from '@codemirror/legacy-modes/mode/groovy';
        import { haskell } from '@codemirror/legacy-modes/mode/haskell';
        import { jsonld } from '@codemirror/legacy-modes/mode/javascript';
        import { lua } from '@codemirror/legacy-modes/mode/lua';
        import { perl } from '@codemirror/legacy-modes/mode/perl';
        import { protobuf } from '@codemirror/legacy-modes/mode/protobuf';
        import { r } from '@codemirror/legacy-modes/mode/r';
        import { ruby } from '@codemirror/legacy-modes/mode/ruby';
        import { swift } from '@codemirror/legacy-modes/mode/swift';
        import { vb } from '@codemirror/legacy-modes/mode/vb';
        import { verilog } from '@codemirror/legacy-modes/mode/verilog';
        const legacy = (parser) => new LanguageSupport(StreamLanguage.define(parser));
        globalThis.__VditorCMChunks.legacy = {
            'c#': () => legacy(csharp),
            'clojure': () => legacy(clojure),
            'coffeescript': () => legacy(coffeeScript),
            'dart': () => legacy(dart),
            'erlang': () => legacy(erlang),
            'f#': () => legacy(fSharp),
            'groovy': () => legacy(groovy),
            'haskell': () => legacy(haskell),
            'json-ld': () => legacy(jsonld),
            'kotlin': () => legacy(kotlin),
            'lua': () => legacy(lua),
            'objective-c': () => legacy(objectiveC),
            'objective-c++': () => legacy(objectiveCpp),
            'perl': () => legacy(perl),
            'protobuf': () => legacy(protobuf),
            'r': () => legacy(r),
            'ruby': () => legacy(ruby),
            'scala': () => legacy(scala),
            'swift': () => legacy(swift),
            'vb.net': () => legacy(vb),
            'verilog': () => legacy(verilog),
        };
    `,
};

export async function buildCodeMirrorLanguageChunks() {
    mkdirSync(distCmDir, { recursive: true });
    mkdirSync(resourceCmDir, { recursive: true });

    await Promise.all(
        Object.entries(CHUNK_SOURCES).map(([name, contents]) =>
            build({
                stdin: {
                    contents,
                    resolveDir: root,
                    sourcefile: `${name}.js`,
                    loader: 'js',
                },
                bundle: true,
                format: 'iife',
                platform: 'browser',
                target: 'es2018',
                minify: true,
                outfile: resolve(distCmDir, `${name}.js`),
                plugins: [runtimeBridgePlugin],
            }),
        ),
    );

    cpSync(distCmDir, resourceCmDir, { recursive: true });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    await buildCodeMirrorLanguageChunks();
}
