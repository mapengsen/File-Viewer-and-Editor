import { notify } from '../../../../src/notifications.js';
import * as vscode from 'vscode';
import { bindRefresh, takeTextPreview } from '../../../../src/file-refresh.js';
import { Handler } from '../common/handler';
import { ReactApp } from '../common/reactApp';
import { getExtensionResourceRoots } from '../common/extensionResource';
import { formatToml } from './toml';

const normalizeEol = (text: string) => text.replace(/\r\n/g, '\n');

export class TomlEditorProvider implements vscode.CustomTextEditorProvider {
    constructor(private readonly context: vscode.ExtensionContext) {}

    resolveCustomTextEditor(document: vscode.TextDocument, panel: vscode.WebviewPanel) {
        panel.webview.options = { enableScripts: true, localResourceRoots: getExtensionResourceRoots(this.context) };
        const handler = Handler.bind(panel, document.uri);
        let ready = false;
        let writing = false;

        const snapshot = () => ({ text: normalizeEol(document.getText()), version: document.version });
        const buildProblemPayload = () => {
            const issue = vscode.languages.getDiagnostics(document.uri).find(diagnostic => diagnostic.source === 'TOML');
            return {
                version: document.version,
                issue: issue && { line: issue.range.start.line + 1, column: issue.range.start.character + 1, message: issue.message },
            };
        };
        const reportProblem = () => {
            handler.emit('tomlProblem', buildProblemPayload());
        };
        const diagnosticListener = vscode.languages.onDidChangeDiagnostics(event => {
            if (ready && event.uris.some(uri => uri.toString() === document.uri.toString())) reportProblem();
        });
        panel.onDidDispose(() => diagnosticListener.dispose());

        bindRefresh(panel, document.uri, () => {
            if (!ready || writing) return false;
            handler.emit('tomlSnapshot', snapshot());
            reportProblem();
        });

        handler.on('init', () => {
            ready = true;
            handler.emit('tomlSnapshot', { ...snapshot(), reset: true });
            reportProblem();
        }).on('externalUpdate', () => {
            if (ready && !writing) handler.emit('tomlSnapshot', snapshot());
        }).on('tomlEdit', async message => {
            if (!ready || writing || typeof message?.text !== 'string') return;
            const before = snapshot();
            if (message.version !== before.version) {
                handler.emit('tomlConflict', before);
                return;
            }
            const text = normalizeEol(message.text);
            if (text === before.text) {
                handler.emit('tomlAck', before);
                return;
            }

            const eolText = document.eol === vscode.EndOfLine.CRLF ? text.replace(/\n/g, '\r\n') : text;
            const edit = new vscode.WorkspaceEdit();
            edit.replace(document.uri, new vscode.Range(document.positionAt(0), document.positionAt(document.getText().length)), eolText);
            writing = true;
            try {
                const applied = await vscode.workspace.applyEdit(edit);
                const after = snapshot();
                handler.emit(applied && after.text === text ? 'tomlAck' : 'tomlConflict', after);
            } catch (error) {
                handler.emit('tomlConflict', snapshot());
                throw error;
            } finally {
                writing = false;
            }
        }).on('tomlSave', async () => {
            if (await document.save()) return;
            void notify.warn('Could not save the TOML file.');
        }).on('tomlFormat', async () => {
            const version = document.version;
            const settings = vscode.workspace.getConfiguration('editor', { uri: document.uri, languageId: 'toml' });
            const options = { insertSpaces: settings.get('insertSpaces', true), tabSize: settings.get('tabSize', 4) };
            let text: string | undefined;
            try {
                const formatted = await formatToml(document.getText(), options, document.eol);
                if (version === document.version) text = normalizeEol(formatted);
            } finally {
                handler.emit('tomlFormatted', { text, version });
            }
        });

        ready = true;
        return ReactApp.view(panel.webview, {
            route: 'toml',
            documentCacheId: document.uri.toString(),
            initialMessages: [
                { type: 'tomlSnapshot', content: { ...snapshot(), reset: true } },
                { type: 'tomlProblem', content: buildProblemPayload() },
            ],
        }, undefined, takeTextPreview(document));
    }
}
