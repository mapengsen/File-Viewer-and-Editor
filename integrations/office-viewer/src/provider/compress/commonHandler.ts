import * as vscode from 'vscode';
import { basename, extname, join, parse } from 'path';
import { Handler } from "@/common/handler";
import { isUriReadOnly } from '@/common/fileReadOnly';
import { Uri, workspace } from 'vscode';
import JSZip from 'jszip';
import { emitFileOfficeOpen, emitVirtualOfficeOpen, isVirtualUri } from '@/provider/handlers/officeContent';

const fileSaveTimes: Record<string, number> = {};
const INTERNAL_SAVE_CHANGE_WINDOW_MS = 1500;

export function shouldSkipFileChange(uri: Uri): boolean {
    const lastSaveTime = fileSaveTimes[uri.toString()];
    return !!(lastSaveTime && Date.now() - lastSaveTime < INTERNAL_SAVE_CHANGE_WINDOW_MS);
}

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
    const send = async () => {
        if (shouldSkipFileChange(uri)) {
            return;
        }
        readOnly = await isUriReadOnly(uri);
        if (isVirtualUri(uri)) {
            void emitVirtualOfficeOpen(handler, uri);
            return;
        }
        await emitFileOfficeOpen(handler, uri, handler.panel.webview);
    }
    const events = handler
        .on("editInVSCode", (full: boolean) => {
            const side = full ? vscode.ViewColumn.Active : vscode.ViewColumn.Beside;
            vscode.commands.executeCommand('vscode.openWith', uri, "default", side);
        })
    if (!options?.skipOpen) {
        events.on("init", () => { void send(); }).on("fileChange", () => { void send(); })
    }
    events
        .on("change", () => {
            setDirty(handler, uri, true);
        })
        .on("save", async (content) => {
            let res = Array.isArray(content) ? new Uint8Array(content) : new TextEncoder().encode(content);
            if (readOnly || extension === '.xlsm') {
                handler.emit('saveAs', { content: [...res], ext: extension === '.xlsm' ? 'xlsx' : extension.slice(1) });
                return;
            }
            if (extension === '.dotx') {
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
            fileSaveTimes[uri.toString()] = Date.now();
            await workspace.fs.writeFile(uri, res)
            fileSaveTimes[uri.toString()] = Date.now();
            setDirty(handler, uri, false);
            handler.emit("saveDone")
        })
        .on("saveAs", async (payload: { content: number[], ext?: string }) => {
            const res = new Uint8Array(payload.content);
            const ext = (payload.ext ?? 'xlsx').toLowerCase();
            const { dir, name } = parse(uri.fsPath);
            const defaultFileName = `${name}.${ext}`;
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
            fileSaveTimes[target.toString()] = Date.now();
            await workspace.fs.writeFile(target, res);
            fileSaveTimes[target.toString()] = Date.now();
            setDirty(handler, uri, false);
            handler.emit("saveDone");
            await vscode.commands.executeCommand('vscode.openWith', target, 'fileEditor.officeViewer');
        })
        .on('developerTool', () => vscode.commands.executeCommand('workbench.action.toggleDevTools'))
        .on('openExternal', (url: string) => {
            if (url) {
                vscode.env.openExternal(vscode.Uri.parse(url));
            }
        })
        .on('dispose', () => {
            delete fileSaveTimes[uri.toString()];
        })
}
