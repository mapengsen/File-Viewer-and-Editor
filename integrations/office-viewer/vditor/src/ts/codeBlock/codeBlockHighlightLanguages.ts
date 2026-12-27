import { LanguageSupport, StreamLanguage } from "@codemirror/language";

import { addScript } from "../util/addScript";
import { buildCodeMirrorLanguageMap } from "./codeBlockLanguageHints";
import { ensureCodeMirrorRuntimeGlobal, getCodeMirrorCdn } from "./cmRuntimeBridge";
import { getNginxLanguageSupport } from "./nginxLanguage";

const languageMap = buildCodeMirrorLanguageMap();

/** DOM / Lute 语言名 → CodeMirror 高亮语言名 */
const HIGHLIGHT_LANGUAGE_ALIASES: Record<string, string> = {
    math: "latex",
    tex: "latex",
};

const PLANTUML_KEYWORDS =
    "abstract|actor|alt|as|autonumber|boundary|box|class|component|create|deactivate|destroy"
    + "|else|endif|end|entity|enum|folder|fork|group|header|hide|if|interface|legend|loop"
    + "|namespace|node|note|opt|package|participant|person|rectangle|ref|repeat|return"
    + "|skinparam|split|start|state|title|together|usecase|while";

/** StreamLanguage.token 须返回字符串标签名，不能返回 @lezer/highlight 的 Tag 对象 */
const plantumlLanguage = StreamLanguage.define({
    name: "plantuml",
    startState: () => ({}),
    token(stream) {
        if (stream.eatSpace()) {
            return null;
        }
        if (stream.match(/^@[\w-]+/)) {
            return "annotation";
        }
        if (stream.match(/^#[0-9a-fA-F]{3,8}\b/)) {
            return "number";
        }
        if (stream.match(/^"(?:[^"\\]|\\.)*"/)) {
            return "string";
        }
        if (stream.match(/^'[^'\n]*/)) {
            return "comment";
        }
        if (stream.match(/^\/\/.*/)) {
            return "comment";
        }
        if (stream.match(/^\/\*(?:[^*]|\*(?!\/))*\*\//)) {
            return "comment";
        }
        if (stream.match(/^(?:<[<]?--?[>]?|--?[>]?>|<-->|<->|\.{2,}>|==?)/)) {
            return "operator";
        }
        if (stream.match(new RegExp(`^(?:${PLANTUML_KEYWORDS})\\b`, "i"))) {
            return "keyword";
        }
        stream.next();
        return null;
    },
});

const plantumlLanguageSupport = new LanguageSupport(plantumlLanguage);

const INLINE_LANGUAGE_SUPPORTS: Record<string, () => LanguageSupport> = {
    nginx: getNginxLanguageSupport,
    plantuml: () => plantumlLanguageSupport,
};

/** Canonical lowercase language name → lazy bundle chunk filename under dist/js/cm-langs/<chunk>.js */
const LANGUAGE_CHUNK_BY_CANONICAL: Record<string, string> = {
    "javascript": "javascript",
    "typescript": "javascript",
    "jsx": "javascript",
    "tsx": "javascript",
    "python": "python",
    "json": "json",
    "html": "html",
    "vue": "html",
    "angular template": "html",
    "css": "css",
    "scss": "css",
    "sass": "css",
    "less": "css",
    "markdown": "markdown",
    "c": "cpp",
    "c++": "cpp",
    "java": "java",
    "rust": "rust",
    "go": "go",
    "sql": "sql",
    "mysql": "sql",
    "postgresql": "sql",
    "sqlite": "sql",
    "mariadb sql": "sql",
    "ms sql": "sql",
    "plsql": "sql",
    "xml": "xml",
    "yaml": "yaml",
    "jinja": "yaml",
    "php": "php",
    "webassembly": "wast",
    "mermaid": "mermaid",
    "latex": "latex",
    "shell": "shell",
    "dockerfile": "shell",
    "toml": "shell",
    "properties files": "shell",
    "diff": "shell",
    "cmake": "shell",
    "http": "shell",
    "powershell": "shell",
    "c#": "legacy",
    "clojure": "legacy",
    "coffeescript": "legacy",
    "dart": "legacy",
    "erlang": "legacy",
    "f#": "legacy",
    "groovy": "legacy",
    "haskell": "legacy",
    "json-ld": "legacy",
    "kotlin": "legacy",
    "lua": "legacy",
    "objective-c": "legacy",
    "objective-c++": "legacy",
    "perl": "legacy",
    "protobuf": "legacy",
    "r": "legacy",
    "ruby": "legacy",
    "scala": "legacy",
    "swift": "legacy",
    "vb.net": "legacy",
    "verilog": "legacy",
};

const cachedSupports = new Map<string, LanguageSupport>();
const pendingChunkLoads = new Map<string, Promise<void>>();

export const resolveCodeMirrorHighlightLanguage = (languageName: string): string => {
    const lower = languageName.trim().toLowerCase();
    return HIGHLIGHT_LANGUAGE_ALIASES[lower] ?? lower;
};

const resolveCanonicalHighlightKey = (languageName: string): string => {
    const resolved = resolveCodeMirrorHighlightLanguage(languageName);
    if (resolved === "latex" || resolved === "mermaid" || resolved === "plantuml" || resolved === "nginx") {
        return resolved;
    }
    const spec = languageMap[resolved];
    return spec ? spec.name.toLowerCase() : resolved;
};

const loadLanguageChunk = (chunkId: string): Promise<void> => {
    const chunks = ensureCodeMirrorRuntimeGlobal();
    if (chunks[chunkId]) {
        return Promise.resolve();
    }
    let pending = pendingChunkLoads.get(chunkId);
    if (!pending) {
        const cdn = getCodeMirrorCdn();
        const prefix = cdn ? `${cdn}/dist/js/cm-langs` : "dist/js/cm-langs";
        pending = addScript(`${prefix}/${chunkId}.js`, `vditorCmLang_${chunkId}`)
            .then(() => {
                pendingChunkLoads.delete(chunkId);
            })
            .catch(() => {
                pendingChunkLoads.delete(chunkId);
            });
        pendingChunkLoads.set(chunkId, pending);
    }
    return pending;
};

export const loadCodeMirrorHighlightLanguage = async (
    languageName: string,
): Promise<LanguageSupport | undefined> => {
    const canonical = resolveCanonicalHighlightKey(languageName);
    if (!canonical) {
        return undefined;
    }
    const cached = cachedSupports.get(canonical);
    if (cached) {
        return cached;
    }
    const inlineSupport = INLINE_LANGUAGE_SUPPORTS[canonical];
    if (inlineSupport) {
        const support = inlineSupport();
        cachedSupports.set(canonical, support);
        return support;
    }
    const chunkId = LANGUAGE_CHUNK_BY_CANONICAL[canonical];
    if (!chunkId) {
        return undefined;
    }
    await loadLanguageChunk(chunkId);
    const factory = ensureCodeMirrorRuntimeGlobal()[chunkId]?.[canonical];
    if (!factory) {
        return undefined;
    }
    const support = factory();
    cachedSupports.set(canonical, support);
    return support;
};
