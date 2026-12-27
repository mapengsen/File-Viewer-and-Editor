interface CodeMirrorLanguageSpec {
    name: string;
    alias: string[];
}

interface CodeMirrorLanguageEntry {
    canonical: string;
    terms: string[];
}

type LanguageHintData = IHintData & {
    current?: boolean;
};

/** 在 @codemirror/language-data 之外补充的语言别名 */
const EXTRA_LANGUAGE_ALIASES: Record<string, string[]> = {
    Shell: ["bash", "sh", "zsh", "shell", "shellscript", "console", "terminal"],
};

/** Static metadata extracted from @codemirror/language-data so grammar bundles are not eagerly pulled into index.min.js */
const codeMirrorLanguages: CodeMirrorLanguageSpec[] = [
    { name: "C", alias: ["c"] },
    { name: "C++", alias: ["cpp", "c++"] },
    { name: "CSS", alias: ["css"] },
    { name: "Go", alias: ["go"] },
    { name: "HTML", alias: ["xhtml", "html"] },
    { name: "Java", alias: ["java"] },
    { name: "JavaScript", alias: ["ecmascript", "js", "node", "javascript"] },
    { name: "Jinja", alias: ["jinja"] },
    { name: "JSON", alias: ["json5", "json"] },
    { name: "JSX", alias: ["jsx"] },
    { name: "LESS", alias: ["less"] },
    { name: "MariaDB SQL", alias: ["mariadb sql"] },
    { name: "Markdown", alias: ["markdown"] },
    { name: "MS SQL", alias: ["ms sql"] },
    { name: "MySQL", alias: ["mysql"] },
    { name: "PHP", alias: ["php"] },
    { name: "PLSQL", alias: ["plsql"] },
    { name: "PostgreSQL", alias: ["postgresql"] },
    { name: "Python", alias: ["python"] },
    { name: "Rust", alias: ["rust"] },
    { name: "Sass", alias: ["sass"] },
    { name: "SCSS", alias: ["scss"] },
    { name: "SQL", alias: ["sql"] },
    { name: "SQLite", alias: ["sqlite"] },
    { name: "TSX", alias: ["tsx"] },
    { name: "TypeScript", alias: ["ts", "typescript"] },
    { name: "WebAssembly", alias: ["webassembly"] },
    { name: "XML", alias: ["rss", "wsdl", "xsd", "xml"] },
    { name: "YAML", alias: ["yml", "yaml"] },
    { name: "C#", alias: ["csharp", "cs", "c#"] },
    { name: "Clojure", alias: ["clojure"] },
    { name: "CMake", alias: ["cmake"] },
    { name: "CoffeeScript", alias: ["coffee", "coffee-script", "coffeescript"] },
    { name: "Dart", alias: ["dart"] },
    { name: "diff", alias: ["diff"] },
    { name: "Dockerfile", alias: ["dockerfile"] },
    { name: "Erlang", alias: ["erlang"] },
    { name: "F#", alias: ["fsharp", "f#"] },
    { name: "Groovy", alias: ["groovy"] },
    { name: "Haskell", alias: ["haskell"] },
    { name: "HTTP", alias: ["http"] },
    { name: "JSON-LD", alias: ["jsonld", "json-ld"] },
    { name: "Kotlin", alias: ["kotlin"] },
    { name: "Lua", alias: ["lua"] },
    { name: "Nginx", alias: ["nginx"] },
    { name: "Objective-C", alias: ["objective-c", "objc"] },
    { name: "Objective-C++", alias: ["objective-c++", "objc++"] },
    { name: "Perl", alias: ["perl"] },
    { name: "PowerShell", alias: ["powershell"] },
    { name: "Properties files", alias: ["ini", "properties", "properties files"] },
    { name: "ProtoBuf", alias: ["protobuf"] },
    { name: "R", alias: ["rscript", "r"] },
    { name: "Ruby", alias: ["jruby", "macruby", "rake", "rb", "rbx", "ruby"] },
    { name: "Scala", alias: ["scala"] },
    { name: "Shell", alias: ["bash", "sh", "zsh", "shell"] },
    { name: "Swift", alias: ["swift"] },
    { name: "LaTeX", alias: ["tex", "latex"] },
    { name: "TOML", alias: ["toml"] },
    { name: "VB.NET", alias: ["vb.net"] },
    { name: "Verilog", alias: ["verilog"] },
    { name: "Vue", alias: ["vue"] },
    { name: "Angular Template", alias: ["angular template"] },
];

const buildLanguageEntries = (): CodeMirrorLanguageEntry[] => {
    const entries: CodeMirrorLanguageEntry[] = [];
    for (const language of codeMirrorLanguages) {
        const terms = new Set<string>([language.name, ...language.alias]);
        const extra = EXTRA_LANGUAGE_ALIASES[language.name];
        if (extra) {
            for (const alias of extra) {
                terms.add(alias);
            }
        }
        entries.push({
            canonical: language.name,
            terms: [...terms],
        });
    }
    return entries;
};

const CODE_MIRROR_LANGUAGE_ENTRIES: CodeMirrorLanguageEntry[] = buildLanguageEntries();

export const getPlainTextLanguageLabel = (): string =>
    window.VditorI18n?.plaintext || "Plain Text";

const PLAIN_TEXT_LANGUAGE_TERMS = ["plain text", "plaintext", "plain", "text"];

export const toCodeBlockLanguageName = (displayName: string): string => {
    if (displayName === getPlainTextLanguageLabel() || displayName === "Plain Text") {
        return "";
    }
    return displayName;
};

/** VS Code languageId / vscode-editor-data mode → CodeMirror 可识别的别名 */
const VSCODE_EDITOR_MODE_ALIASES: Record<string, string> = {
    typescriptreact: "tsx",
    javascriptreact: "jsx",
    shellscript: "shell",
    shell: "shell",
    bash: "shell",
    zsh: "shell",
    sh: "shell",
    csharp: "csharp",
    cs: "csharp",
    fsharp: "fsharp",
    fs: "fsharp",
    vb: "vb",
    objectivec: "objective-c",
    "objective-c": "objective-c",
    objectivecpp: "objective-cpp",
    "objective-cpp": "objective-cpp",
    cpp: "cpp",
    "c++": "cpp",
    cuda: "cuda",
    "cuda-cpp": "cuda",
    jsonc: "json",
    json5: "json",
    dockercompose: "yaml",
    "dockercompose-yaml": "yaml",
    jupyter: "python",
    pip: "pip",
    "pip-requirements": "pip",
    plaintext: "",
    text: "",
    restructuredtext: "rst",
    rst: "rst",
    tex: "latex",
    "vue-html": "vue",
    "vue-postcss": "vue",
    wgsl: "wgsl",
    hlsl: "hlsl",
    glsl: "glsl",
    shaderlab: "hlsl",
    scminput: "scheme",
    handlebars: "handlebars",
    hbs: "handlebars",
    gradle: "groovy",
    npm: "json",
    "ignore": "ignore",
    dotenv: "shell",
    properties: "properties",
    "gradle-kotlin-dsl": "kotlin",
};

export const normalizePasteFenceLanguage = (raw: string): string => {
    const trimmed = raw.trim();
    if (!trimmed) {
        return "";
    }
    const vscodeKey = trimmed.toLowerCase();
    const mapped = VSCODE_EDITOR_MODE_ALIASES[vscodeKey];
    const candidate = mapped !== undefined ? mapped : trimmed;
    if (!candidate) {
        return "";
    }
    const resolved = resolveCodeMirrorLanguageName(candidate);
    return resolved.toLowerCase();
};

export const resolveCodeMirrorLanguageName = (languageName: string): string => {
    const normalized = toCodeBlockLanguageName(languageName.trim());
    if (!normalized) {
        return "";
    }
    const lower = normalized.toLowerCase();
    for (const entry of CODE_MIRROR_LANGUAGE_ENTRIES) {
        if (entry.canonical.toLowerCase() === lower) {
            return entry.canonical;
        }
        for (const term of entry.terms) {
            if (term.toLowerCase() === lower) {
                return entry.canonical;
            }
        }
    }
    return normalized;
};

export const isSameCodeMirrorLanguage = (languageName: string, candidateName: string): boolean =>
    resolveCodeMirrorLanguageName(languageName).toLowerCase() ===
    resolveCodeMirrorLanguageName(candidateName).toLowerCase();

const plainTextMatchesQuery = (query: string): boolean => {
    const lower = query.trim().toLowerCase();
    if (!lower) {
        return true;
    }
    const label = getPlainTextLanguageLabel().toLowerCase();
    if (label.includes(lower)) {
        return true;
    }
    for (const term of PLAIN_TEXT_LANGUAGE_TERMS) {
        if (term.includes(lower) || lower.includes(term)) {
            return true;
        }
    }
    return false;
};

export const buildCodeMirrorLanguageMap = (): Record<string, CodeMirrorLanguageSpec> => {
    const map: Record<string, CodeMirrorLanguageSpec> = {};
    for (const language of codeMirrorLanguages) {
        map[language.name.toLowerCase()] = language;
        for (const alias of language.alias) {
            map[alias.toLowerCase()] = language;
        }
        const extra = EXTRA_LANGUAGE_ALIASES[language.name];
        if (extra) {
            for (const alias of extra) {
                map[alias.toLowerCase()] = language;
            }
        }
    }
    return map;
};

const PINNED_CODE_MIRROR_LANGUAGES = [
    "Shell",
    "JavaScript",
    "TypeScript",
    "Python",
    "Java",
    "C",
    "C++",
    "C#",
    "Go",
    "Rust",
    "SQL",
    "HTML",
    "CSS",
    "JSON",
    "YAML",
    "Markdown",
    "PHP",
    "Ruby",
    "Kotlin",
    "Swift",
    "Vue",
    "XML",
    "SCSS",
];

const pinnedLanguageOrder = new Map(PINNED_CODE_MIRROR_LANGUAGES.map((name, index) => [name, index]));

const sortLanguageNamesWithPinnedFirst = (names: string[]) => {
    const remaining = new Set(names);
    const sorted: string[] = [];
    for (const pinned of PINNED_CODE_MIRROR_LANGUAGES) {
        if (remaining.has(pinned)) {
            sorted.push(pinned);
            remaining.delete(pinned);
        }
    }
    const rest = [...remaining].sort((a, b) => a.localeCompare(b, undefined, {sensitivity: "base"}));
    for (const name of rest) {
        sorted.push(name);
    }
    return sorted;
};

const sortHintDataWithPinnedFirst = (items: IHintData[]) => {
    return items.sort((a, b) => {
        const aPinned = pinnedLanguageOrder.get(a.value);
        const bPinned = pinnedLanguageOrder.get(b.value);
        if (aPinned !== undefined && bPinned !== undefined) {
            return aPinned - bPinned;
        }
        if (aPinned !== undefined) {
            return -1;
        }
        if (bPinned !== undefined) {
            return 1;
        }
        return a.value.localeCompare(b.value, undefined, {sensitivity: "base"});
    });
};

export const getAllCodeMirrorLanguageNames = (): string[] => {
    const names: string[] = [getPlainTextLanguageLabel()];
    for (const entry of CODE_MIRROR_LANGUAGE_ENTRIES) {
        names.push(entry.canonical);
    }
    return sortLanguageNamesWithPinnedFirst(names);
};

export const filterCodeMirrorLanguageNames = (query: string): string[] => {
    const lower = query.trim().toLowerCase();
    const all = getAllCodeMirrorLanguageNames();
    if (!lower) {
        return all;
    }
    const matched = new Set<string>();
    if (plainTextMatchesQuery(lower)) {
        matched.add(getPlainTextLanguageLabel());
    }
    for (const entry of CODE_MIRROR_LANGUAGE_ENTRIES) {
        for (const term of entry.terms) {
            if (term.toLowerCase().includes(lower)) {
                matched.add(entry.canonical);
                break;
            }
        }
    }
    return sortLanguageNamesWithPinnedFirst([...matched]);
};

export const matchCodeMirrorLanguages = (key: string, currentLanguage = ""): IHintData[] => {
    const matchLangData: LanguageHintData[] = [];
    const lower = key.toLowerCase();
    const addLanguage = (html: string, value: string) => {
        matchLangData.push({
            html,
            value,
            current: isSameCodeMirrorLanguage(currentLanguage, value),
        });
    };
    if (plainTextMatchesQuery(lower)) {
        addLanguage(getPlainTextLanguageLabel(), getPlainTextLanguageLabel());
    }
    for (const entry of CODE_MIRROR_LANGUAGE_ENTRIES) {
        let matched = false;
        for (const term of entry.terms) {
            if (term.toLowerCase().indexOf(lower) > -1) {
                matched = true;
                break;
            }
        }
        if (matched) {
            addLanguage(entry.canonical, entry.canonical);
        }
    }
    return sortHintDataWithPinnedFirst(matchLangData);
};
