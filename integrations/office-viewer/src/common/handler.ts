import { notify } from '../../../../src/notifications.js';
import * as vscode from 'vscode';
import { SimpleEventEmitter } from "./simpleEventEmitter";
import { WebviewPanel } from "vscode";
import { Output } from "./Output";
import { bindShortcutSettings } from '../../../../src/shortcut-settings.js';
import { watchFile, takePreloaded, takeRestored } from '../../../../src/file-refresh.js';

export class Handler {

    private isEnd: boolean;
    constructor(public panel: WebviewPanel, private eventEmitter: SimpleEventEmitter) { }

    on(event: string, callback: (content: any) => any | Promise<any>): this {
        if (event != 'init') {
            const listens = this.eventEmitter.listeners(event)
            if (listens.length >= 1) {
                this.eventEmitter.removeListener(event, listens[0])
            }
        }
        this.eventEmitter.on(event, async (content: any) => {
            try {
                await callback(content)
            } catch (error) {
                Output.debug(error)
                notify.error(error.message)
            }
        })
        return this;
    }

    emit(event: string, content?: any) {
        if (this.isEnd) return this;
        this.panel.webview.postMessage({ type: event, content })
        return this;
    }

    public static bind(panel: WebviewPanel, uri: vscode.Uri): Handler {
        bindShortcutSettings(panel, uri);
        const eventEmitter = new SimpleEventEmitter();

        const changeDocumentSubscription = vscode.workspace.onDidChangeTextDocument(e => {
            if (e.document.uri.toString() === uri.toString() && e.contentChanges.length > 0) {
                eventEmitter.emit("externalUpdate", e)
            }
        });
        const handle = new Handler(panel, eventEmitter)
        panel.onDidDispose(() => {
            handle.isEnd = true;
            changeDocumentSubscription.dispose()
            eventEmitter.emit("dispose")
        });

        // bind from webview
        panel.webview.onDidReceiveMessage((message) => {
            eventEmitter.emit(message.type, message.content)
        })
        return handle;
    }

    private initialBytes?: Uint8Array;

    async preparePreview(uri: vscode.Uri) {
        const prepared = await takeRestored(uri);
        this.initialBytes = prepared?.bytes;
        return prepared?.frame;
    }

    takeBytes() {
        const bytes = this.initialBytes;
        this.initialBytes = undefined;
        return bytes;
    }

    async takePreloaded(uri: vscode.Uri): Promise<Uint8Array | undefined> {
        return this.takeBytes() ?? await takePreloaded(uri);
    }

    // Re-run the original loader (including archive parsing) on disk changes.
    onFileOpen(uri: vscode.Uri, load: () => Promise<void>, event = 'init') {
        let ready = false;
        let loading = Promise.resolve();
        const enqueue = () => {
            const result = loading.then(() => { if (!this.isEnd) return load(); });
            loading = result.catch(() => {});
            return result;
        };
        this.on(event, options => {
            ready = true;
            if (!options?.initialPayloadConsumed) return enqueue();
        });
        watchFile(this.panel, uri, (_current: () => boolean, manual: boolean) => ready || manual ? enqueue() : undefined);
    }
}
