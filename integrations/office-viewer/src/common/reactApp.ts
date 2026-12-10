import * as vscode from 'vscode';
import { extensionResource, readExtensionText } from './extensionResource';
import { IconService } from '../service/icon/iconService';

export class ReactApp {
    private static context: vscode.ExtensionContext;
    private static webviewUri: vscode.Uri;

    public static init(context: vscode.ExtensionContext) {
        this.context = context;
        this.webviewUri = extensionResource(context, 'out', 'webview');
    }

    public static async view(webview: vscode.Webview, option: { route: string; documentCacheId?: string }) {
        const html = await readExtensionText(this.context, 'out', 'webview', 'index.html');
        const iconConfig = IconService.getInstance().getWebviewConfig(this.context, webview);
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
            ...iconConfig,
            language: vscode.env.language,
            config: vscode.workspace.getConfiguration('fileEditor'),
        }).replace(/&/g, '&amp;').replace(/'/g, '&#39;').replace(/</g, '&lt;');
        const baseUrl = webview.asWebviewUri(this.webviewUri).toString();
        webview.html = html
            .replace('{{csp}}', policy)
            .replace('{{configs}}', () => config)
            .replace('<base href="/">', `<base href="${baseUrl}/">`);
    }
}
