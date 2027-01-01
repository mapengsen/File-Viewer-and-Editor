import { useScrollPosition } from '../../util/viewPosition';
import { LineMarkButton } from '../../util/LineMarkButton';
import { MoonOutlined, SunOutlined } from "@ant-design/icons";
import { Alert, Spin } from "antd";
import { DocxEditor, type DocxEditorRef } from "@eigenpal/docx-editor-react";
import "@eigenpal/docx-editor-react/styles.css";
import { useCallback, useEffect, useRef, useState } from "react";
import { handler, matchesShortcut, vscodeApi } from "../../util/vscode";
import { loadOfficeBuffer } from "../../util/loadOfficeContent";
import { bindLineMarks } from "../../../../resource/line-marks.mjs";
import { hasShortcutOverride } from "../../../../resource/shortcuts.mjs";
import { getConfigs } from "../../util/vscodeConfig";
import "./Word.css";

type WordColorMode = "light" | "adaptive";

function keepFindInWord(event: KeyboardEvent) {
    if (matchesShortcut(event, '', 'mod+f')) event.stopPropagation();
}

function dispatchConfiguredWordShortcut(event: KeyboardEvent) {
    if (!event.isTrusted) return;
    for (const [action, key] of [['find', 'f'], ['replace', 'h'], ['link', 'k']]) {
        if (!hasShortcutOverride(action)) continue;
        const fallback = 'mod+' + key;
        const assigned = matchesShortcut(event, action);
        if (!assigned && !matchesShortcut(event, '', fallback)) continue;
        if (assigned && matchesShortcut(event, '', fallback)) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        if (assigned) document.dispatchEvent(new KeyboardEvent('keydown', {
            key, code: 'Key' + key.toUpperCase(), bubbles: true, cancelable: true,
            ctrlKey: !navigator.userAgent.includes('Mac OS'), metaKey: navigator.userAgent.includes('Mac OS'),
        }));
        return;
    }
}

const WORD_COLOR_MODE_KEY = "office-word-color-mode";

function loadWordColorMode(): WordColorMode {
    const state = vscodeApi?.getState?.() as { wordColorMode?: WordColorMode } | undefined;
    if (state?.wordColorMode === "light" || state?.wordColorMode === "adaptive") {
        return state.wordColorMode;
    }
    try {
        const saved = localStorage.getItem(WORD_COLOR_MODE_KEY);
        if (saved === "light" || saved === "adaptive") {
            return saved;
        }
    } catch { }
    return "light";
}

function saveWordColorMode(mode: WordColorMode) {
    try {
        localStorage.setItem(WORD_COLOR_MODE_KEY, mode);
    } catch { }
    if (vscodeApi?.setState) {
        const prev = (vscodeApi.getState?.() ?? {}) as Record<string, unknown>;
        vscodeApi.setState({ ...prev, wordColorMode: mode });
    }
}

interface WordOpenPayload {
    path?: string;
    buffer?: number[];
    error?: string;
    readOnly?: boolean;
    fileName?: string;
    documentCacheId?: string;
    nonce?: number;
}

export default function Word() {
    const editorRef = useRef<DocxEditorRef>(null);
    const readOnlyRef = useRef(false);
    const [colorMode, setColorMode] = useState<WordColorMode>(loadWordColorMode);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [readOnly, setReadOnly] = useState(false);
    const [documentBuffer, setDocumentBuffer] = useState<ArrayBuffer | undefined>(undefined);
    useEffect(() => {
        if (!documentBuffer) return;
        document.addEventListener('keydown', keepFindInWord);
        document.addEventListener('keydown', dispatchConfiguredWordShortcut, true);
        return () => {
            document.removeEventListener('keydown', keepFindInWord);
            document.removeEventListener('keydown', dispatchConfiguredWordShortcut, true);
        };
    }, [documentBuffer]);
    const [documentKey, setDocumentKey] = useState("");
    // The editor collects headings when showOutline turns on. Its initial
    // render happens before the parsed document has an editor view.
    const [viewReady, setViewReady] = useState(false);
    const handleViewReady = useCallback(() => setViewReady(true), []);
    useScrollPosition('.docx-editor__scroll-container:has(.layout-page)', !loading && documentBuffer);
    useScrollPosition('.docx-outline-nav', !loading && documentBuffer, 'outline');
    useEffect(() => {
        if (!documentBuffer) return;
        const view = document.querySelector<HTMLElement>('.word-viewer');
        const config = getConfigs();
        if (view && config?.documentCacheId) return bindLineMarks({
            activeRoot: () => view,
            editable: !readOnlyRef.current,
            cacheId: config.documentCacheId,
            accepts: element => !!element.closest('.layout-page'),
        });
    }, [documentBuffer, documentKey]);
    const [fileName, setFileName] = useState("");
    const [commentsSidebarOpen, setCommentsSidebarOpen] = useState(false);
    const skipCommentsAutoOpenRef = useRef(true);

    const adaptiveColorMode = colorMode === "adaptive";

    const toggleColorMode = () => {
        setColorMode((prev) => {
            const next: WordColorMode = prev === "adaptive" ? "light" : "adaptive";
            saveWordColorMode(next);
            return next;
        });
    };

    const emitSave = useCallback((buffer: ArrayBuffer) => {
        const bytes = new Uint8Array(buffer);
        const content: number[] = new Array(bytes.length);
        for (let i = 0; i < bytes.length; i++) {
            content[i] = bytes[i];
        }
        handler.emit("save", content);
    }, []);

    const handleSave = useCallback(async () => {
        const buffer = await editorRef.current?.save();
        if (!buffer) {
            return;
        }
        emitSave(buffer);
    }, [emitSave]);

    const loadGeneration = useRef(0);
    const loadDocument = useCallback(async (payload: WordOpenPayload) => {
        const request = ++loadGeneration.current;
        setLoading(true);
        setError(null);
        setDocumentBuffer(undefined);
        setViewReady(false);

        try {
            const fileReadOnly = payload.readOnly === true;
            readOnlyRef.current = fileReadOnly;
            setReadOnly(fileReadOnly);
            setFileName(payload.fileName ?? "");
            setDocumentKey(`${payload.documentCacheId ?? ""}-${payload.nonce ?? Date.now()}`);
            skipCommentsAutoOpenRef.current = true;
            setCommentsSidebarOpen(false);
            const buffer = await loadOfficeBuffer(payload);
            if (request === loadGeneration.current) setDocumentBuffer(buffer);
        } catch (e) {
            if (request === loadGeneration.current) setError(e instanceof Error ? e.message : "Failed to load document");
        } finally {
            if (request === loadGeneration.current) setLoading(false);
        }
    }, []);

    useEffect(() => {
        handler
            .on("open", (payload: WordOpenPayload) => {
                return loadDocument(payload);
            })
            .emit("init");
    }, [loadDocument]);

    useEffect(() => {
        const onKeyDown = (e: KeyboardEvent) => {
            if (matchesShortcut(e, 'save', 'mod+s')) {
                e.preventDefault();
                void handleSave();
            }
        };
        window.addEventListener("keydown", onKeyDown);
        return () => window.removeEventListener("keydown", onKeyDown);
    }, [handleSave]);

    return (
        <div className={`word-viewer${adaptiveColorMode ? " word-viewer--vscode-theme" : ""}`}>
            {documentBuffer && !loading && !error && <LineMarkButton className="dark-mode-toggle word-line-mark" />}
            <button
                type="button"
                className="dark-mode-toggle"
                title={adaptiveColorMode ? "切换亮色" : "切换暗色（跟随 VS Code 主题）"}
                aria-label={adaptiveColorMode ? "Switch to light mode" : "Switch to adaptive dark mode"}
                onClick={toggleColorMode}
            >
                {adaptiveColorMode ? <SunOutlined /> : <MoonOutlined />}
            </button>
            <Spin spinning={loading} fullscreen />
            {error && <Alert type="error" message={error} showIcon style={{ margin: 16 }} />}
            {readOnly && !loading && !error && documentBuffer && (
                <div className="word-readonly-banner">Read-only — edits will be saved to a new file</div>
            )}
            {documentBuffer && !loading && !error && (
                <DocxEditor
                    key={documentKey}
                    ref={editorRef}
                    className="word-editor"
                    documentBuffer={documentBuffer}
                    documentName={fileName}
                    documentNameEditable={false}
                    readOnly={readOnly}
                    {...(readOnly ? { mode: "viewing" as const } : {})}
                    commentsSidebarOpen={commentsSidebarOpen}
                    onCommentsSidebarOpenChange={(open) => {
                        if (open && skipCommentsAutoOpenRef.current) {
                            skipCommentsAutoOpenRef.current = false;
                            return;
                        }
                        setCommentsSidebarOpen(open);
                    }}
                    colorMode="light"
                    onEditorViewReady={handleViewReady}
                    showOutline={viewReady}
                    showFileOpen={false}
                    showHelpMenu={false}
                    onChange={() => {
                        if (!readOnlyRef.current) {
                            handler.emit("change");
                        }
                    }}
                    onSave={emitSave}
                />
            )}
        </div>
    );
}
