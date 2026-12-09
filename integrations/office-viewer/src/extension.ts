import * as vscode from 'vscode';
import { Global } from './common/global';
import { MarkdownEditorProvider } from './provider/markdownEditorProvider';
import { OfficeViewerProvider } from './provider/officeViewerProvider';
import { ArchiveViewerProvider } from './provider/archiveViewerProvider';
import { MarkdownService } from './service/markdownService';
import { switchCsvEditor } from './service/csvService';
import { FileUtil } from './common/fileUtil';
import { ReactApp } from './common/reactApp';
import { activateYaml } from './provider/yaml';
import { activateXml } from './provider/xml';
import { activateToml } from './provider/toml';
import { TomlEditorProvider } from './provider/tomlEditor';
import { IconService } from './service/icon/iconService';
import { autoClearCacheStorage } from './service/autoClearCacheStorage';

export async function activate(context: vscode.ExtensionContext) {
	await Global.init(context);
	autoClearCacheStorage(context);

	await IconService.getInstance().init(context);

	activateYaml(context);
	activateXml(context);
	activateToml(context);

	const viewOption = { webviewOptions: { retainContextWhenHidden: true } };
	const searchableViewOption = { webviewOptions: { ...viewOption.webviewOptions, enableFindWidget: true } };
	FileUtil.init(context)
	ReactApp.init(context)
	const markdownService = new MarkdownService(context);
	const viewerInstance = new OfficeViewerProvider(context);
	const archiveViewerInstance = new ArchiveViewerProvider(context);

	const markdownEditorProvider = new MarkdownEditorProvider(context)
	context.subscriptions.push(
		vscode.commands.registerCommand('fileEditor.markdown.switch', (uri) => { markdownService.switchEditor(uri) }),
		vscode.commands.registerCommand('fileEditor.csv.switch', (uri) => { switchCsvEditor(uri) }),
		vscode.commands.registerCommand('fileEditor.markdown.paste', () => { markdownService.loadClipboardImage() }),

		vscode.window.registerCustomEditorProvider("fileEditor.markdownViewer", markdownEditorProvider, viewOption),
		vscode.window.registerCustomEditorProvider("fileEditor.markdownPreview", markdownEditorProvider, viewOption),
		vscode.window.registerCustomEditorProvider('fileEditor.toml', new TomlEditorProvider(context), viewOption),
		archiveViewerInstance.bindCustomEditor(searchableViewOption),

		...viewerInstance.bindCustomEditors(searchableViewOption)
	);
}

export function deactivate() { }
