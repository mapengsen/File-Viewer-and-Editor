import { ReactApp } from '@/common/reactApp';
import { getFileSuffix } from '@/common/fileSuffix';
import { Handler } from '@/common/handler';
import { getExtensionResourceRoots } from '@/common/extensionResource';
import { handleCommonEvent } from '@/provider/compress/commonHandler';
import * as vscode from 'vscode';

type ArchiveHandlersModule = typeof import('./compress/archiveHandlers');
let archiveHandlersCache: ArchiveHandlersModule | undefined;
function getArchiveHandlers(): ArchiveHandlersModule {
	if (!archiveHandlersCache) {
		archiveHandlersCache = require('./archiveHandlers.js') as ArchiveHandlersModule;
	}
	return archiveHandlersCache;
}

/**
 * Desktop-only archive preview (zip, 7z, rar, tar, etc.).
 * Kept separate from {@link OfficeViewerProvider} so web builds do not pull compress dependencies.
 */
export class ArchiveViewerProvider implements vscode.CustomReadonlyEditorProvider {

	constructor(private context: vscode.ExtensionContext) { }

	bindCustomEditor(viewOption: { webviewOptions: vscode.WebviewPanelOptions }) {
		return vscode.window.registerCustomEditorProvider('fileEditor.archiveViewer', this, viewOption);
	}

	public openCustomDocument(uri: vscode.Uri, _openContext: vscode.CustomDocumentOpenContext, _token: vscode.CancellationToken): vscode.CustomDocument {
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
		const suffix = getFileSuffix(uri.fsPath);
		handleCommonEvent(uri, handler, { skipOpen: true });

		switch (suffix) {
			case '.zip':
			case '.jar':
			case '.apk':
			case '.vsix':
			case '.crx':
				void getArchiveHandlers().handleZip(uri, handler);
				break;
			case '.7z':
				void getArchiveHandlers().handleSevenZip(uri, handler);
				break;
			case '.rar':
				void getArchiveHandlers().handleRar(uri, handler);
				break;
			case '.tar.gz':
				void getArchiveHandlers().handleTarGz(uri, handler, true);
				break;
			case '.tar':
				void getArchiveHandlers().handleTarGz(uri, handler, false);
				break;
			default:
				vscode.commands.executeCommand('vscode.openWith', uri, 'default');
				return;
		}

		await ReactApp.view(webview, { route: 'zip', documentCacheId: uri.toString() }, undefined, frame);
	}
}
