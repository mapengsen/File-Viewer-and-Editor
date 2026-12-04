import { ReactApp } from '@/common/reactApp';
import { getFileSuffix } from '@/common/fileSuffix';
import * as vscode from 'vscode';
import { Handler } from '../common/handler';
import { Util } from '../common/util';
import { handleImage, isImage } from './handlers/imageHanlder';
import { handleSvg } from './handlers/svgHandler';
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
		handleCommonEvent(uri, handler, isSvg ? { skipOpen: true } : undefined);
		if (isSvg) {
			route = 'svg';
			handleSvg(handler, uri);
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
				return this.loadPdfViewer(webview);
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

		if (route) return ReactApp.view(webview, { route });
	}

	private async loadPdfViewer(webview: vscode.Webview) {
		const html = await readExtensionText(this.context, 'resource', 'pdf', 'viewer.html');
		webview.html = html.replace('{{baseUrl}}', this.getBaseUrl(webview, 'pdf'));
	}

	private async loadXhtml(panel: vscode.WebviewPanel, uri: vscode.Uri, folder: vscode.Uri) {
		const { webview } = panel;
		webview.options = { enableScripts: false, localResourceRoots: [folder] };
		const refresh = async () => {
			const content = vscode.workspace.textDocuments.find(doc => doc.uri.toString() === uri.toString())?.getText() ?? await readUriText(uri);
			webview.html = Util.buildPath(content, webview, folder);
		};
		await refresh();
		Util.listen(panel, uri, () => void refresh().catch(error => console.error(error)));
	}

	private getBaseUrl(webview: vscode.Webview, path: string) {
		const baseUrl = webview.asWebviewUri(extensionResource(this.context, 'resource', path))
			.toString().replace(/\?.+$/, '').replace('https://git', 'https://file');
		return baseUrl;
	}

}
