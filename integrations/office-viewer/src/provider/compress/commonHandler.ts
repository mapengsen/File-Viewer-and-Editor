import { notify } from '../../../../../src/notifications.js';
import * as vscode from 'vscode';
import { basename, extname, join, parse } from 'path';
import { Handler } from "@/common/handler";
import { isUriReadOnly } from '@/common/fileReadOnly';
import { Uri, workspace } from 'vscode';
import { loadOfficePayload } from '@/provider/handlers/officeContent';
import { createHash } from 'node:crypto';
import { watchFile } from '../../../../../src/file-refresh.js';

const digest = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

function setDirty(handler: Handler, uri: Uri, dirty: boolean) {
    const panel = handler.panel;
    const fileName = basename(uri.fsPath);
    panel.title = dirty ? `${fileName}*` : fileName;
    if (dirty) {
        void vscode.commands.executeCommand('workbench.action.keepEditor');
    }
}

export function handleCommonEvent(uri: Uri, handler: Handler, options?: { skipOpen?: boolean }) {
    const extension = extname(uri.path).toLowerCase();
    let readOnly = false;
    let dirty = false;
    let conflict = false;
    let saving = false;
    let savedHash: string | undefined;
    let generation = 0;
    let preparedPayload: any;
    const isInlineSafePayload = (payload: any): boolean => {
        if (!payload) return false;
        if (ArrayBuffer.isView(payload.buffer) || payload.buffer instanceof ArrayBuffer) return false;
        if (Array.isArray(payload.buffer) && payload.buffer.length > 65536) return false;
        return true;
    };
    const prepareInitialInlinePayload = async () => {
        const payload = await loadPayload();
        if (isInlineSafePayload(payload)) {
            return payload;
        }
        // Keep binary/typed-array payload (e.g. from takePreloaded) for structured-clone delivery on 'init'
        preparedPayload = payload;
        return undefined;
    };
    const loadPayload = async () => {
        try {
            readOnly = await isUriReadOnly(uri);
            return await loadOfficePayload(uri, handler.panel.webview, readOnly, handler.takeBytes());
        } catch (error) {
            return {
                path: uri.fsPath, scheme: uri.scheme, ext: extension, error: error.message,
            };
        }
    };
    const send = async (current?: () => boolean) => {
        const request = ++generation;
        try {
            readOnly = await isUriReadOnly(uri);
            const payload = await loadOfficePayload(uri, handler.panel.webview, readOnly);
            if (current && (!current() || dirty || saving)) return false;
            if (generation === request) handler.emit('open', payload);
        } catch (error) {
            if (current) throw error;
            if (generation === request) handler.emit('open', {
                path: uri.fsPath, scheme: uri.scheme, ext: extension, error: error.message,
            });
        }
    };
    const write = async (target: Uri, bytes: Uint8Array) => {
        if (target.toString() !== uri.toString()) return workspace.fs.writeFile(target, bytes);
        if (conflict) throw new Error('The file changed on disk. Save your changes to a different file.');
        saving = true;
        try {
            await workspace.fs.writeFile(target, bytes);
            savedHash = digest(bytes);
        } finally {
            saving = false;
        }
    };
    const saveAs = async (payload: { content: number[] | Uint8Array, ext?: string }) => {
        const res = payload.content instanceof Uint8Array ? payload.content : new Uint8Array(payload.content);
        const ext = (payload.ext ?? 'xlsx').toLowerCase();
        const { dir, name } = parse(uri.fsPath);
        const defaultFileName = conflict ? `${name}-copy.${ext}` : `${name}.${ext}`;
        const defaultUri = uri.scheme === 'file'
            ? Uri.file(join(dir, defaultFileName))
            : Uri.joinPath(uri, '..', defaultFileName);
        const filterMap: Record<string, { label: string; exts: string[] }> = {
            xlsx: { label: 'Excel Workbook', exts: ['xlsx'] },
            xlsm: { label: 'Excel Macro-Enabled Workbook', exts: ['xlsm'] },
            xls: { label: 'Excel 97-2003 Workbook', exts: ['xls'] },
            ods: { label: 'OpenDocument Spreadsheet', exts: ['ods'] },
            csv: { label: 'CSV (Comma delimited)', exts: ['csv'] },
            parquet: { label: 'Apache Parquet', exts: ['parquet'] },
            docx: { label: 'Word Document', exts: ['docx'] },
            dotx: { label: 'Word Template', exts: ['dotx'] },
        };
        const info = filterMap[ext] ?? { label: ext.toUpperCase(), exts: [ext] };
        const target = await vscode.window.showSaveDialog({
            defaultUri,
            filters: { [info.label]: info.exts },
        });
        if (!target) return;
        if (extname(target.path).toLowerCase() !== '.' + ext) {
            throw new Error(`Use the .${ext} extension for this export.`);
        }
        if (extension === '.xlsm' && target.toString() === uri.toString()) {
            throw new Error('Save the edited workbook as a new .xlsx file to keep the original macros.');
        }
        await write(target, res);
        dirty = false;
        setDirty(handler, uri, false);
        handler.emit("saveDone");
        await vscode.commands.executeCommand('vscode.openWith', target, 'fileEditor.officeViewer');
    };
    const events = handler
        .on("editInVSCode", (full: boolean) => {
            const side = full ? vscode.ViewColumn.Active : vscode.ViewColumn.Beside;
            vscode.commands.executeCommand('vscode.openWith', uri, "default", side);
        })
    if (!options?.skipOpen) {
        events.on("init", () => {
            if (preparedPayload !== undefined) {
                const payload = preparedPayload;
                preparedPayload = undefined;
                handler.emit('open', payload);
                return;
            }
            return send();
        });
        watchFile(handler.panel, uri, async (current: () => boolean, manual: boolean) => {
            if (saving) return false;
            if (manual) return dirty ? false : send(current);
            // Only ignore our own bytes. An AI edit can follow a save immediately.
            if (savedHash && digest(await workspace.fs.readFile(uri)) === savedHash) return;
            if (!current() || saving) return false;
            savedHash = undefined;
            if (dirty) {
                if (!conflict) void notify.warn(
                    basename(uri.fsPath) + ' changed on disk. Your unsaved edits were kept. Save a copy before reloading.'
                );
                conflict = true;
                return false;
            }
            conflict = false;
            return send(current);
        });
    }
    events
        .on("change", (changed = true) => {
            dirty = changed;
            setDirty(handler, uri, dirty);
        })
        .on("save", async (content) => {
            let res = Array.isArray(content) ? new Uint8Array(content) : new TextEncoder().encode(content);
            if (readOnly || conflict || extension === '.xlsm') {
                await saveAs({ content: res, ext: extension === '.xlsm' ? 'xlsx' : extension.slice(1) });
                return;
            }
            if (extension === '.dotx') {
                const jszipMod = require('jszip') as { default?: typeof import('jszip') } & typeof import('jszip');
                const JSZip = jszipMod.default ?? jszipMod;
                const zip = await JSZip.loadAsync(res);
                const types = zip.file('[Content_Types].xml');
                if (!types) throw new Error('The Word template has no content type table.');
                const xml = await types.async('string');
                zip.file('[Content_Types].xml', xml.replace(
                    'application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml',
                    'application/vnd.openxmlformats-officedocument.wordprocessingml.template.main+xml',
                ));
                res = await zip.generateAsync({ type: 'uint8array' });
            }
            await write(uri, res);
            dirty = false;
            setDirty(handler, uri, false);
            handler.emit("saveDone")
        })
        .on("saveAs", saveAs)
        .on('developerTool', () => vscode.commands.executeCommand('workbench.action.toggleDevTools'))
        .on('openExternal', (url: string) => {
            if (url) {
                vscode.env.openExternal(vscode.Uri.parse(url));
            }
        });
    return { loadPayload, prepareInitialInlinePayload };
}
