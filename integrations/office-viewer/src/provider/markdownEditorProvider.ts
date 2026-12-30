import { adjustImgPath, getWorkspacePath } from '@/common/fileUtil';
import { isAbsolute, parse, resolve } from 'path';
import * as vscode from 'vscode';
import { extensionResource, getExtensionResourceRoots, readExtensionText } from '@/common/extensionResource';
import { ensureParentDirectory } from '@/common/workspaceFs';
import { Handler } from '../common/handler';
import { Util } from '../common/util';
import { Holder } from '../service/markdown/holder';
import { MarkdownService } from '../service/markdownService';
import { Global, i18n } from '@/common/global';
import { openWikiLink } from '@/service/markdown/wikilink';
import {
    broadcastToMarkdownWebviews,
    consumePendingBlockScroll,
    registerMarkdownWebview,
    unregisterMarkdownWebview,
} from '@/service/markdown/blockScroll';
import { ViewerSettingsService } from '@/service/viewerSettingsService';
import { parseWebviewResourceUri } from '@/common/webviewUri';
import { bindRefresh, takeTextPreview, withFirstFrame } from '../../../../src/file-refresh.js';
import { MarkdownDocumentSync } from '@/service/markdown/documentSync';
import { MarkdownImageWatcher } from '@/service/markdown/imageWatcher';
import { openLinkedFile } from '@/service/markdown/linkedFile';

function getRuntimePlatform(): string {
    if (typeof process !== 'undefined' && process.platform) {
        return process.platform;
    }
    return 'web';
}

export interface MarkdownEditorProviderOptions {
    isWeb?: boolean;
}

const MARKDOWN_SYNC_CONFIG_KEYS = [
    'preventMacOptionKey',
    'editMode',
    'showLineNumbers',
    'pasteFormat',
    'editorTheme',
    'codeMirrorTheme',
    'mermaidTheme',
] as const;

type MarkdownSyncConfigKey = typeof MARKDOWN_SYNC_CONFIG_KEYS[number];

const VSCODE_TO_VDITOR_LANG = new Map<string, string>([
    ['en', 'en_US'],
    ['zh-cn', 'zh_CN'],
    ['zh-tw', 'zh_TW'],
    ['ja', 'ja_JP'],
    ['ko', 'ko_KR'],
    ['ru', 'ru_RU'],
]);

function resolveVditorLanguage(vscodeLanguage?: string): string {
    if (!vscodeLanguage) {
        return 'en_US';
    }
    return VSCODE_TO_VDITOR_LANG.get(vscodeLanguage.toLowerCase()) ?? 'en_US';
}

function escapeJsonForScript(json: string): string {
    return json
        .replace(/&/g, '\\u0026')
        .replace(/</g, '\\u003c')
        .replace(/>/g, '\\u003e')
        .replace(/\u2028/g, '\\u2028')
        .replace(/\u2029/g, '\\u2029');
}

/**
 * support view and edit office files.
 */
export class MarkdownEditorProvider implements vscode.CustomTextEditorProvider {

    private static legacyGlobalStatePurged = false;

    private countStatus: vscode.StatusBarItem;
    private countOwner?: vscode.WebviewPanel;

    constructor(
        private context: vscode.ExtensionContext, private options: MarkdownEditorProviderOptions = {}
    ) {
        this.countStatus = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
        context.subscriptions.push(this.countStatus);
        this.purgeLegacyGlobalState();
        MarkdownEditorProvider.registerConfigSync(this.context);
    }

    static registerConfigSync(context: vscode.ExtensionContext): void {
        if (MarkdownEditorProvider.configSyncRegistered) {
            return;
        }
        MarkdownEditorProvider.configSyncRegistered = true;
        context.subscriptions.push(
            vscode.workspace.onDidChangeConfiguration((event) => {
                const config = vscode.workspace.getConfiguration('fileEditor');
                const patch: Partial<Record<MarkdownSyncConfigKey, unknown>> = {};
                let changed = false;
                for (const key of MARKDOWN_SYNC_CONFIG_KEYS) {
                    if (event.affectsConfiguration(`fileEditor.${key}`)) {
                        patch[key] = config.get(key);
                        changed = true;
                    }
                }
                if (changed) {
                    broadcastToMarkdownWebviews('markdownConfig', patch);
                }
            }),
        );
    }

    private static configSyncRegistered = false;

    private purgeLegacyGlobalState() {
        if (MarkdownEditorProvider.legacyGlobalStatePurged) {
            return;
        }
        MarkdownEditorProvider.legacyGlobalStatePurged = true;
        const state = this.context.globalState;
        for (const key of state.keys()) {
            if (key.startsWith('scrollTop_')) {
                void state.update(key, undefined);
            }
        }
    }

    private getFolders(): vscode.Uri[] {
        if (vscode.env.uiKind === vscode.UIKind.Web) {
            return [];
        }
        const data = [];
        for (let i = 65; i <= 90; i++) {
            data.push(vscode.Uri.file(`${String.fromCharCode(i)}:/`))
        }
        return data;
    }

    private getWorkspaceUriByFileUtil(uri: vscode.Uri): vscode.Uri | undefined {
        const workspacePath = getWorkspacePath(uri);
        if (!workspacePath) {
            return undefined;
        }
        return vscode.Uri.file(workspacePath);
    }

    resolveCustomTextEditor(document: vscode.TextDocument, webviewPanel: vscode.WebviewPanel, token: vscode.CancellationToken): void | Thenable<void> {
        // console.log('schema', document.uri.scheme, document.uri.path, document.uri.query);
        const uri = document.uri;
        const webview = webviewPanel.webview;
        const folderPath = vscode.Uri.joinPath(uri, '..')
        const imageRoots = [
            folderPath,
            ...(vscode.workspace.workspaceFolders?.map(folder => folder.uri) ?? []),
            ...this.getFolders(),
        ];
        webview.options = {
            enableScripts: true,
            localResourceRoots: [
                ...getExtensionResourceRoots(this.context),
                ...imageRoots,
            ],
        }
        const handler = Handler.bind(webviewPanel, uri);
        const images = new MarkdownImageWatcher(webviewPanel, imageRoots);
        webviewPanel.onDidDispose(() => images.dispose());
        handler.on('imageSources', sources => images.setSources(sources));
        void this.handleMarkdown(document, handler, folderPath);
        handler.on('developerTool', () => vscode.commands.executeCommand('workbench.action.toggleDevTools'))
    }

    private async handleMarkdown(document: vscode.TextDocument, handler: Handler, folderPath: vscode.Uri) {

        const uri = document.uri;
        const webview = handler.panel.webview;

        let content = document.getText();
        const contextUri = extensionResource(this.context, 'resource', 'markdown');
        const rootPath = webview.asWebviewUri(contextUri).toString();

        let totalLines = document.lineCount;
        let activeLine: number | undefined;
        const showActiveCount = () => {
            if (!handler.panel.active) return;
            Holder.activeDocument = document;
            this.countOwner = handler.panel;
            const position = activeLine && activeLine <= totalLines ? `${activeLine} / ${totalLines}` : String(totalLines);
            this.countStatus.text = i18n('ext.markdown.statusBar', position, String(content.length));
            this.countStatus.show();
        };
        const hideCount = () => {
            if (this.countOwner !== handler.panel) return;
            this.countOwner = undefined;
            this.countStatus.hide();
        };
        const updateContent = (text: string) => {
            if (text !== content) {
                content = text;
                totalLines = text.split(/\r\n?|\n/).length;
            }
            showActiveCount();
        };
        handler.panel.onDidChangeViewState(({ webviewPanel }) => {
            if (webviewPanel.active) showActiveCount();
            else hideCount();
            if (!webviewPanel.visible) void flushDocumentSync();
        });

        const documentSync = new MarkdownDocumentSync(nextContent => this.updateTextDocument(document, nextContent));
        let documentSyncTimer: ReturnType<typeof setTimeout> | undefined;
        let pendingDocumentSync: string | undefined;
        const flushDocumentSync = async () => {
            if (documentSyncTimer) {
                clearTimeout(documentSyncTimer);
                documentSyncTimer = undefined;
            }
            if (pendingDocumentSync === undefined) {
                return;
            }
            const nextContent = pendingDocumentSync;
            pendingDocumentSync = undefined;
            await documentSync.update(nextContent);
        };
        const scheduleDocumentSync = (newContent: string) => {
            pendingDocumentSync = newContent;
            updateContent(newContent);
            if (documentSyncTimer) {
                clearTimeout(documentSyncTimer);
            }
            // Debounce to avoid triggering VS Code built-in mermaid-markdown-features
            // re-parsing on every keystroke (ANTLR token recognition errors in console).
            documentSyncTimer = setTimeout(() => void flushDocumentSync(), 400);
        };
        const config = vscode.workspace.getConfiguration("fileEditor");
        registerMarkdownWebview(uri, handler);
        handler.panel.onDidDispose(() => {
            void flushDocumentSync();
            hideCount();
            unregisterMarkdownWebview(uri);
        });
        bindRefresh(handler.panel, uri, () => {
            const text = document.getText().replace(/\r/g, '');
            if (pendingDocumentSync !== undefined || documentSync.isWriteback(text) || content.replace(/\r/g, '') !== text) return false;
            handler.emit('refreshMarkdown', text);
        });
        const buildOpenPayload = (viewerSettings: { enabled: boolean; settings?: unknown }) => {
            const workspaceUri = this.getWorkspaceUriByFileUtil(uri);
            return {
                content,
                rootPath,
                workspaceBaseUrl: workspaceUri ? webview.asWebviewUri(workspaceUri).toString().replace(/\?.+$/, '') : '',
                documentCacheId: `${uri.scheme}:${uri.toString()}`,
                pendingFragment: consumePendingBlockScroll(uri),
                shouldRestoreFocus: config.get<boolean>("restoreViewState", false),
                config: this.getMarkdownWebviewConfig(config),
                viewerSettings,
            };
        };
        handler.on("activeLine", (line) => {
            activeLine = Number.isSafeInteger(line) && line > 0 ? line : undefined;
            showActiveCount();
        });
        handler.on("ready", () => {
            showActiveCount();
        }).on("init", async () => {
            const viewerSettings = await ViewerSettingsService.loadForWebview();
            handler.emit("open", buildOpenPayload(viewerSettings));
            showActiveCount();
        }).on("externalUpdate", e => {
            const updatedText = e.document.getText()?.replace(/\r/g, '');
            // A delayed writeback can arrive after the webview has already sent newer edits.
            // Echoing it back would replace the editor DOM and reset the cursor.
            if (documentSync.isWriteback(updatedText) || content == updatedText) return;
            updateContent(updatedText);
            handler.emit("update", updatedText)
        }).on("command", (command) => {
            vscode.commands.executeCommand(command)
        }).on("openLink", async (linkUri: string) => {
            if (linkUri.startsWith('wiki:')) {
                const error = await openWikiLink(uri, linkUri);
                if (error) handler.emit('openLinkError', error);
                return;
            }
            const localUri = parseWebviewResourceUri(linkUri, uri);
            if (localUri) {
                const error = await openLinkedFile(localUri);
                if (error) handler.emit('openLinkError', error);
            } else {
                vscode.env.openExternal(vscode.Uri.parse(linkUri));
            }
        }).on("codeMirrorTheme", (theme: string) => {
            const validThemes = [
                "Auto", "default",
                "Github", "Solarized Light", "Material Light", "Quiet Light", "One Light",
                "Dracula", "Monokai", "One Dark", "Solarized Dark", "Material Dark",
            ];
            if (validThemes.includes(theme)) {
                Global.updateConfig("codeMirrorTheme", theme === "default" ? "Auto" : theme);
            }
        }).on("editorTheme", (theme: string) => {
            const validThemes = [
                "Auto", "Light", "Solarized", "Warm Light", "Dim Light",
                "One Dark", "Github Dark", "Nord", "Monokai", "Dracula",
            ];
            if (validThemes.includes(theme)) {
                Global.updateConfig("editorTheme", theme);
            }
        }).on("mermaidTheme", (theme: string) => {
            const validThemes = [
                "Auto", "Light", "Forest", "Ocean", "Sunset",
                "Dark", "Dracula", "Monokai", "Nord",
            ];
            if (validThemes.includes(theme)) {
                Global.updateConfig("mermaidTheme", theme);
            }
        }).on("editMode", (mode: string) => {
            if (mode === "wysiwyg" || mode === "ir") {
                Global.updateConfig("editMode", mode);
            }
        }).on("showLineNumbers", (show: boolean) => {
            if (typeof show === "boolean") {
                Global.updateConfig("showLineNumbers", show);
            }
        }).on("pasteFormat", (mode: string) => {
            if (mode === "withFormat" || mode === "plainText" || mode === "moderate") {
                Global.updateConfig("pasteFormat", mode);
            }
        }).on("img", async (payload) => {
            const imgData: string = typeof payload === 'string' ? payload : payload.data;
            const ext: string = typeof payload === 'string' ? 'png' : (payload.ext || 'png');
            const imageMarkdown = await this.saveImageAndBuildMarkdown(uri, imgData, ext);
            if (imageMarkdown) {
                handler.emit('insertImageMarkdown', imageMarkdown);
            }
        }).on("insertImage", async () => {
            const files = await vscode.window.showOpenDialog({
                canSelectMany: false,
                filters: { Images: ['jpg', 'jpeg', 'png', 'gif', 'webp', 'svg', 'bmp', 'ico'] },
                title: i18n('ext.markdown.selectImage'),
            });
            if (!files || files.length === 0) return;
            const sourceUri = files[0];
            const ext = parse(sourceUri.fsPath).ext.replace('.', '').toLowerCase() || 'png';
            const fileBytes = await vscode.workspace.fs.readFile(sourceUri);
            const imageMarkdown = await this.saveImageAndBuildMarkdown(uri, fileBytes, ext);
            if (imageMarkdown) {
                handler.emit('insertImageMarkdown', imageMarkdown);
            }
        }).on("editInVSCode", (full: boolean) => {
            const side = full ? vscode.ViewColumn.Active : vscode.ViewColumn.Beside;
            vscode.commands.executeCommand('vscode.openWith', uri, "default", side);
        }).on("showInFolder", () => {
            if (vscode.env.uiKind !== vscode.UIKind.Web) {
                vscode.commands.executeCommand('revealFileInOS', uri);
            }
        }).on("save", (newContent) => {
            scheduleDocumentSync(newContent);
        }).on("doSave", async (saveContent) => {
            pendingDocumentSync = saveContent;
            updateContent(saveContent);
            await flushDocumentSync();
            vscode.commands.executeCommand('workbench.action.files.save');
        }).on("export", (option) => {
            vscode.commands.executeCommand('workbench.action.files.save');
            new MarkdownService(this.context).exportMarkdown(uri, option)
        }).on('developerTool', () => {
            vscode.commands.executeCommand('workbench.action.toggleDevTools')
        }).on('openAbout', () => {
        }).on('openExternal', (url: string) => {
            if (url) {
                vscode.env.openExternal(vscode.Uri.parse(url));
            }
        }).on('syncViewerSettings', async (settings) => {
            if (await ViewerSettingsService.exists()) {
                await ViewerSettingsService.writeFromVditor(settings);
            }
        }).on('editViewerSettings', async (settings) => {
            await ViewerSettingsService.createAndOpen(settings);
        })

        const basePath = Global.getConfig('workspacePathAsImageBasePath') ?
            vscode.Uri.file(getWorkspacePath(folderPath)) : folderPath;
        const baseUrl = webview.asWebviewUri(basePath).toString().replace(/\?.+$/, '').replace('https://git', 'https://file');
        const vditorLang = resolveVditorLanguage(vscode.env.language);
        const [indexHtml, viewerSettings] = await Promise.all([
            readExtensionText(this.context, 'resource', 'markdown', 'index.html'),
            ViewerSettingsService.loadForWebview(),
        ]);
        const initialOpenJson = escapeJsonForScript(JSON.stringify(buildOpenPayload(viewerSettings)));
        const htmlWithPaths = Util.buildPath(
            indexHtml
                .replace("{{baseUrl}}", baseUrl)
                .replace(/\{\{vditorLang\}\}/g, vditorLang),
            webview,
            contextUri,
        );
        webview.html = withFirstFrame(htmlWithPaths.replace("{{initialOpenPayload}}", () => initialOpenJson), takeTextPreview(document));
        showActiveCount();
    }

    private getMarkdownWebviewConfig(configuration: vscode.WorkspaceConfiguration) {
        const markdownConfiguration = vscode.workspace.getConfiguration("markdown");
        return {
            editMode: configuration.get<string>("editMode", "wysiwyg"),
            showLineNumbers: configuration.get<boolean>("showLineNumbers", true),
            pasteFormat: configuration.get<string>("pasteFormat", "moderate"),
            editorTheme: configuration.get<string>("editorTheme", "Auto"),
            codeMirrorTheme: configuration.get<string>("codeMirrorTheme", "Auto"),
            mermaidTheme: configuration.get<string>("mermaidTheme", "Auto"),
            preventMacOptionKey: configuration.get<boolean>("preventMacOptionKey", true),
            markdown: {
                math: {
                    macros: markdownConfiguration.get<Record<string, string>>("math.macros", {}),
                },
            },
            language: vscode.env.language,
            isWeb: this.options.isWeb,

            isDev: false,
        };
    }

    private async saveImageAndBuildMarkdown(
        documentUri: vscode.Uri,
        imageData: string | Uint8Array,
        ext: string,
    ): Promise<string | undefined> {
        const { relPath, fullPath } = adjustImgPath(documentUri, ext);
        const imagePath = isAbsolute(fullPath) ? fullPath : `${resolve(documentUri.fsPath, "..")}/${relPath}`.replace(/\\/g, "/");
        const imageUri = vscode.Uri.file(imagePath);
        await ensureParentDirectory(imageUri);
        const bytes = typeof imageData === 'string'
            ? Uint8Array.from(Buffer.from(imageData, 'binary'))
            : imageData;
        await vscode.workspace.fs.writeFile(imageUri, bytes);
        const fileName = parse(relPath).name;
        const adjustRelPath = await MarkdownService.imgExtGuide(imagePath, relPath);
        return `![${fileName}](${adjustRelPath})`;
    }

    private updateTextDocument(document: vscode.TextDocument, content: string) {
        const normalized = content.replace(/\r/g, '');
        if (document.getText().replace(/\r/g, '') === normalized) {
            return Promise.resolve(true);
        }
        const edit = new vscode.WorkspaceEdit();
        edit.replace(document.uri, new vscode.Range(0, 0, document.lineCount, 0), normalized);
        return vscode.workspace.applyEdit(edit);
    }

}
