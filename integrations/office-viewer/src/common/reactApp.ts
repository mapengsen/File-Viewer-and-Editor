import { withFirstFrame } from '../../../../src/file-refresh.js';
import * as vscode from 'vscode';
import { extensionResource, readExtensionText } from './extensionResource';
import { IconService } from '../service/icon/iconService';

interface ViteManifestChunk {
    file: string;
    imports?: string[];
    css?: string[];
}

type ViteManifest = Record<string, ViteManifestChunk>;

const ROUTE_MANIFEST_ENTRY: Record<string, string> = {
    zip: 'src/react/view/compress/Zip.tsx',
    excel: 'src/react/view/excel/Excel.tsx',
    image: 'src/react/view/image/Image.tsx',
    svg: 'src/react/view/svg/SvgViewer.tsx',
    word: 'src/react/view/word/Word.tsx',
    ppt: 'src/react/view/powerpoint/PowerPoint.tsx',
    font: 'src/react/view/fontViewer/FontViewer.tsx',
    epub: 'src/react/view/epub/Epub.tsx',
    icns: 'src/react/view/icns/IcnsViewer.tsx',
    psd: 'src/react/view/psd/PsdViewer.tsx',
    xmind: 'src/react/view/xmind/XmindViewer.tsx',
    parquet: 'src/react/view/parquet/Parquet.tsx',
    toml: 'src/react/view/toml/TomlEditor.tsx',
};

export interface ReactViewInitialMessage {
    type: string;
    content: unknown;
}

export interface ReactViewOptions {
    route: string;
    documentCacheId?: string;
    initialMessages?: ReactViewInitialMessage[];
}

export class ReactApp {
    private static context: vscode.ExtensionContext;
    private static webviewUri: vscode.Uri;
    private static manifestPromise: Promise<ViteManifest | null> | null = null;

    public static init(context: vscode.ExtensionContext) {
        this.context = context;
        this.webviewUri = extensionResource(context, 'out', 'webview');
    }

    private static loadManifest(): Promise<ViteManifest | null> {
        if (!this.manifestPromise) {
            this.manifestPromise = readExtensionText(this.context, 'out', 'webview', 'manifest.json')
                .then((raw) => JSON.parse(raw) as ViteManifest)
                .catch(() => null);
        }
        return this.manifestPromise;
    }

    private static buildRoutePreloadTags(manifest: ViteManifest | null, route: string): string {
        if (!manifest) {
            return '';
        }
        const entryKey = ROUTE_MANIFEST_ENTRY[route];
        if (!entryKey || !manifest[entryKey]) {
            return '';
        }
        const jsFiles = new Set<string>();
        const cssFiles = new Set<string>();
        const visited = new Set<string>();
        const collect = (key: string) => {
            if (visited.has(key)) {
                return;
            }
            visited.add(key);
            const chunk = manifest[key];
            if (!chunk) {
                return;
            }
            if (chunk.file) {
                jsFiles.add(chunk.file);
            }
            for (const css of chunk.css ?? []) {
                cssFiles.add(css);
            }
            for (const imported of chunk.imports ?? []) {
                collect(imported);
            }
        };
        collect(entryKey);
        // Remove root entry assets already linked directly in index.html
        const mainChunk = manifest['index.html'];
        if (mainChunk) {
            jsFiles.delete(mainChunk.file);
            for (const css of mainChunk.css ?? []) {
                cssFiles.delete(css);
            }
        }
        const tags: string[] = [];
        for (const css of cssFiles) {
            tags.push(`<link rel="stylesheet" href="${css}">`);
        }
        for (const js of jsFiles) {
            tags.push(`<link rel="modulepreload" href="${js}">`);
        }
        return tags.join('');
    }

    public static async view(webview: vscode.Webview, option: ReactViewOptions, initial?: Promise<ReactViewInitialMessage | undefined>, frame?: { html?: string; src?: string }) {
        const [html, manifest, iconConfig, message] = await Promise.all([
            readExtensionText(this.context, 'out', 'webview', 'index.html'),
            this.loadManifest(),
            option.route === 'zip'
                ? IconService.getInstance().getWebviewConfigAsync(this.context, webview)
                : Promise.resolve(undefined),
            initial,
        ]);
        const source = webview.cspSource;
        const policy = [
            "default-src 'none'",
            `base-uri ${source}`,
            `script-src ${source} 'wasm-unsafe-eval'`,
            `style-src ${source} 'unsafe-inline'`,
            `img-src ${source} data: blob:`,
            `font-src ${source} data: blob:`,
            `connect-src ${source} blob: data:`,
            `media-src ${source} blob: data:`,
            `frame-src ${source} blob:`,
            `worker-src ${source} blob:`,
        ].join('; ');
        const config = JSON.stringify({
            ...option,
            ...(message ? { initialMessages: [message] } : {}),
            ...(iconConfig ?? {}),
            language: vscode.env.language,
            config: vscode.workspace.getConfiguration('fileEditor'),
        }).replace(/&/g, '&amp;').replace(/'/g, '&#39;').replace(/</g, '&lt;');
        const baseUrl = webview.asWebviewUri(this.webviewUri).toString();
        const preloadTags = this.buildRoutePreloadTags(manifest, option.route);
        webview.html = withFirstFrame(html
            .replace('{{csp}}', policy)
            .replace('{{configs}}', () => config)
            .replace('<base href="/">', () => `<base href="${baseUrl}/">${preloadTags}`), frame);
    }
}
