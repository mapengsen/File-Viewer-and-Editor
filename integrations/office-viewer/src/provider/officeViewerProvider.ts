import { ReactApp } from '@/common/reactApp';
import { getFileSuffix } from '@/common/fileSuffix';
import * as vscode from 'vscode';
import { Handler } from '../common/handler';
import { Util } from '../common/util';
import { handleImage, isImage } from './handlers/imageHanlder';
import { watchFile } from '../../../../src/file-refresh.js';
import { readUriText } from './handlers/officeContent';
import { handleCommonEvent } from './compress/commonHandler';

import { extensionResource, getExtensionResourceRoots, readExtensionText } from '@/common/extensionResource';

/**
 * support view office files
 */
export class OfficeViewerProvider implements vscode.CustomReadonlyEditorProvider {

	constructor(private context: vscode.ExtensionContext) { }

	bindCustomEditors(viewOption: { webviewOptions: vscode.WebviewPanelOptions }) {
		return [
			vscode.window.registerCustomEditorProvider('fileEditor.officeViewer', this, viewOption),
			vscode.window.registerCustomEditorProvider('fileEditor.xhtmlViewer', this, viewOption),
			vscode.window.registerCustomEditorProvider('fileEditor.svgEditor', this, viewOption),
			vscode.window.registerCustomEditorProvider('fileEditor.imageGallery', this, viewOption),
			vscode.window.registerCustomEditorProvider('fileEditor.parquetViewer', this, viewOption),
		];
	}

	public openCustomDocument(uri: vscode.Uri, openContext: vscode.CustomDocumentOpenContext, token: vscode.CancellationToken): vscode.CustomDocument | Thenable<vscode.CustomDocument> {
		return { uri, dispose: (): void => { } };
	}
	public resolveCustomEditor(document: vscode.CustomDocument, webviewPanel: vscode.WebviewPanel, token: vscode.CancellationToken): void | Thenable<void> {
		const uri = document.uri;
		const webview = webviewPanel.webview;
		const folderPath = vscode.Uri.joinPath(uri, '..');
		webview.options = {
			enableScripts: true,
			localResourceRoots: [...getExtensionResourceRoots(this.context), folderPath],
		};

		const handler = Handler.bind(webviewPanel, uri);

		let route: string;
		const suffix = getFileSuffix(uri.fsPath);
		const isSvg = /\.svg$/i.test(suffix);
		handleCommonEvent(uri, handler, { skipOpen: isImage(suffix) || suffix === '.xhtml' });
		if (isSvg) {
			route = 'svg';
		} else if (isImage(suffix)) {
			handleImage(handler, uri, webview);
			route = 'image';
		}
		switch (suffix) {
			case '.xlsx':
			case '.xlsm':
			case '.xls':
			case '.csv':
			case '.tsv':
			case '.ods':
				route = 'excel';
				break;
			case '.docx':
			case '.dotx':
				route = 'word';
				break;
			case '.pptm':
				route = 'ppt';
				break;
			case '.ttf':
			case '.woff':
			case '.woff2':
			case '.otf':
				route = 'font';
				break;
			case '.pdf':
				return this.loadPdfViewer(webview, uri);
			case '.epub':
				route = 'epub';
				break;
			case '.icns':
				route = 'icns';
				break;
			case '.psd':
				route = 'psd';
				break;
			case '.xmind':
				route = 'xmind';
				break;
			case '.parquet':
				route = 'parquet';
				break;
			case '.xhtml':
				return this.loadXhtml(webviewPanel, uri, folderPath);
			default:
				if (route) break;
				vscode.commands.executeCommand('vscode.openWith', uri, 'default');
		}

		if (route) return ReactApp.view(webview, { route, documentCacheId: uri.toString() });
	}

	private async loadPdfViewer(webview: vscode.Webview, uri: vscode.Uri) {
		const html = await readExtensionText(this.context, 'resource', 'pdf', 'viewer.html');
		webview.html = html.replace('{{baseUrl}}', this.getBaseUrl(webview, 'pdf'))
			.replace('{{lineMarksFile}}', () => escapeAttribute(uri.toString()));
	}

	private async loadXhtml(panel: vscode.WebviewPanel, uri: vscode.Uri, folder: vscode.Uri) {
		const { webview } = panel;
		const resource = extensionResource(this.context, 'resource');
		const asset = (name: string) => escapeAttribute(webview.asWebviewUri(vscode.Uri.joinPath(resource, name)).toString());
		webview.options = { enableScripts: true, localResourceRoots: [folder, resource] };
		const refresh = async (current = () => true, manual = false) => {
			const content = vscode.workspace.textDocuments.find(doc => doc.uri.toString() === uri.toString())?.getText() ?? await readUriText(uri);
			if (!current()) return;
			const source = Util.buildPath(content, webview, folder);
			webview.html = `<!doctype html><html><head><meta charset="utf-8">
				<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src ${webview.cspSource}; style-src ${webview.cspSource} 'unsafe-inline' https: http:; frame-src about:; img-src ${webview.cspSource} https: http: data:; font-src ${webview.cspSource} https: http: data:; media-src ${webview.cspSource} https: http: data:;">
				<link rel="stylesheet" href="${asset('line-marks.css')}">
				<style>html,body{margin:0;width:100%;height:100%}iframe{display:block;width:100%;height:100%;border:0}</style></head>
				<body data-refresh="${manual ? Date.now() : 0}" data-line-marks-file="${escapeAttribute(uri.toString())}" data-line-marks-language="${escapeAttribute(vscode.env.language)}">
				<iframe id="preview-document" title="XHTML preview" sandbox="allow-same-origin" srcdoc="${escapeAttribute(source)}"></iframe>
				<script type="module" src="${asset('line-marks.mjs')}"></script></body></html>`;
		};
		watchFile(panel, uri, refresh);
		await refresh();
		Util.listen(panel, uri, () => void refresh().catch(error => console.error(error)));
	}

	private getBaseUrl(webview: vscode.Webview, path: string) {
		const baseUrl = webview.asWebviewUri(extensionResource(this.context, 'resource', path))
			.toString().replace(/\?.+$/, '').replace('https://git', 'https://file');
		return baseUrl;
	}

}

function escapeAttribute(value: string) {
	return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
