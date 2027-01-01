import { ReactApp } from '@/common/reactApp';
import { getFileSuffix } from '@/common/fileSuffix';
import * as vscode from 'vscode';
import { Handler } from '../common/handler';
import { Util } from '../common/util';
import { handleImage, isImage } from './handlers/imageHanlder';
import { watchFile, withFirstFrame } from '../../../../src/file-refresh.js';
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
	public async resolveCustomEditor(document: vscode.CustomDocument, webviewPanel: vscode.WebviewPanel, token: vscode.CancellationToken): Promise<void> {
		const uri = document.uri;
		const webview = webviewPanel.webview;
		const folderPath = vscode.Uri.joinPath(uri, '..');
		webview.options = {
			enableScripts: true,
			localResourceRoots: [...getExtensionResourceRoots(this.context), folderPath],
		};

		const handler = Handler.bind(webviewPanel, uri);
		const frame = await handler.preparePreview(uri);
		if (token.isCancellationRequested) return;

		let route: string;
		const suffix = getFileSuffix(uri.fsPath);
		const isSvg = /\.svg$/i.test(suffix);
		const skipCommonOpen = isImage(suffix) || suffix === '.xhtml';
		const common = handleCommonEvent(uri, handler, { skipOpen: skipCommonOpen });
		let imageControl: ReturnType<typeof handleImage> | undefined;
		if (isSvg) {
			route = 'svg';
		} else if (isImage(suffix)) {
			imageControl = handleImage(handler, uri, webview);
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
				return this.loadPdfViewer(webview, uri, common.prepareInitialInlinePayload, frame);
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
				return this.loadXhtml(webviewPanel, uri, folderPath, handler.takeBytes(), frame);
			default:
				if (route) break;
				vscode.commands.executeCommand('vscode.openWith', uri, 'default');
		}

		if (route) {
			// Load the shell and its asset manifest while preparing the first document.
			const initial = imageControl
				? imageControl.prepareInitialInlineImages().then(content => content && { type: 'images', content })
				: !skipCommonOpen
					? common.prepareInitialInlinePayload().then(content => content && { type: 'open', content })
					: undefined;
			return ReactApp.view(webview, { route, documentCacheId: uri.toString() }, initial, frame);
		}
	}

	private async loadPdfViewer(webview: vscode.Webview, uri: vscode.Uri, prepareInlinePayload: () => Promise<unknown>, frame?: { src?: string }) {
		const [html, initialPayload] = await Promise.all([
			readExtensionText(this.context, 'resource', 'pdf', 'viewer.html'),
			prepareInlinePayload(),
		]);
		const rendered = html.replace('{{baseUrl}}', this.getBaseUrl(webview, 'pdf'))
			.replace('{{lineMarksFile}}', () => escapeAttribute(uri.toString()))
			.replace('{{lineMarksLanguage}}', () => escapeAttribute(vscode.env.language));
		webview.html = withFirstFrame(initialPayload !== undefined
			? rendered.replace('{{initialOpenPayload}}', () => escapeJsonForScript(JSON.stringify(initialPayload)))
			: rendered, frame);
	}

	private async loadXhtml(panel: vscode.WebviewPanel, uri: vscode.Uri, folder: vscode.Uri, bytes?: Uint8Array, frame?: { html?: string }) {
		const { webview } = panel;
		const resource = extensionResource(this.context, 'resource');
		const asset = (name: string) => escapeAttribute(webview.asWebviewUri(vscode.Uri.joinPath(resource, name)).toString());
		webview.options = { enableScripts: true, localResourceRoots: [folder, resource] };
		const refresh = async (current = () => true, manual = false) => {
			const live = vscode.workspace.textDocuments.find(doc => doc.uri.toString() === uri.toString());
			const first = live ? undefined : frame;
			const initial = bytes;
			bytes = frame = undefined;
			const content = live?.getText() ?? (initial ? new TextDecoder().decode(initial) : await readUriText(uri));
			if (!current()) return;
			const source = Util.buildPath(content, webview, folder);
			webview.html = withFirstFrame(`<!doctype html><html><head><meta charset="utf-8">
				<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src ${webview.cspSource}; style-src ${webview.cspSource} 'unsafe-inline' https: http:; frame-src about:; img-src ${webview.cspSource} https: http: data:; font-src ${webview.cspSource} https: http: data:; media-src ${webview.cspSource} https: http: data:;">
				<link rel="stylesheet" href="${asset('line-marks.css')}">
				<style>html,body{margin:0;width:100%;height:100%}iframe{display:block;width:100%;height:100%;border:0}</style></head>
				<body data-refresh="${manual ? Date.now() : 0}" data-line-marks-file="${escapeAttribute(uri.toString())}" data-line-marks-language="${escapeAttribute(vscode.env.language)}">
				<button type="button" data-line-mark-button class="xhtml-line-mark"></button>
				<iframe id="preview-document" title="XHTML preview" sandbox="allow-same-origin" srcdoc="${escapeAttribute(source)}"></iframe>
				<script type="module" src="${asset('line-marks.mjs')}"></script>
				<script type="module" src="${asset('xhtml-position.mjs')}"></script></body></html>`, first);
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

function escapeJsonForScript(json: string) {
	return json
		.replace(/&/g, '\\u0026')
		.replace(/</g, '\\u003c')
		.replace(/>/g, '\\u003e')
		.replace(/\u2028/g, '\\u2028')
		.replace(/\u2029/g, '\\u2029');
}
