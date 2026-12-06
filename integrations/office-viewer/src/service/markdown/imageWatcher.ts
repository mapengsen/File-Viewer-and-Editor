import * as vscode from 'vscode';
import { parseWebviewResourceUri } from '@/common/webviewUri';

function pathKey(path: string) {
    return /^\/[a-z]:\//i.test(path) ? path.toLowerCase() : path;
}

function uriKey(uri: vscode.Uri) {
    return uri.with({ path: pathKey(uri.path), query: '', fragment: '' }).toString();
}

export class MarkdownImageWatcher implements vscode.Disposable {
    private readonly roots: { uri: vscode.Uri; origin: string; path: string }[];
    private readonly watchers = new Map<string, vscode.FileSystemWatcher>();
    private readonly pending = new Set<string>();
    private files = new Map<string, Set<string>>();
    private timer?: ReturnType<typeof setTimeout>;
    private readonly visibility: vscode.Disposable;
    private revision = 0;
    private disposed = false;

    constructor(private readonly panel: vscode.WebviewPanel, roots: readonly vscode.Uri[]) {
        this.roots = roots.map(uri => ({
            uri,
            origin: new URL(panel.webview.asWebviewUri(uri).toString()).origin,
            path: pathKey(uri.path).replace(/\/$/, ''),
        }));
        this.visibility = panel.onDidChangeViewState(() => this.schedule());
    }

    setSources(sources: unknown) {
        if (!Array.isArray(sources)) return;
        const directories = new Map<string, vscode.Uri>();
        const files = new Map<string, Set<string>>();
        for (const source of sources) {
            if (typeof source !== 'string' || !source.startsWith('https://')) continue;
            const resource = parseWebviewResourceUri(source);
            if (!resource) continue;
            const path = pathKey(resource.path);
            const root = this.roots.find(item =>
                source.startsWith(item.origin + '/') && path.startsWith(item.path + '/'));
            if (!root) continue;
            // The webview can encode Remote SSH file URIs with a different scheme.
            const uri = root.uri.with({ path: resource.path, query: '', fragment: '' });
            const directory = vscode.Uri.joinPath(uri, '..');
            directories.set(uriKey(directory), directory);
            const file = uriKey(uri);
            const aliases = files.get(file) ?? new Set<string>();
            aliases.add(source);
            files.set(file, aliases);
        }
        this.files = files;

        for (const [key, watcher] of this.watchers) {
            if (directories.has(key)) continue;
            watcher.dispose();
            this.watchers.delete(key);
        }
        for (const [key, directory] of directories) {
            if (this.watchers.has(key)) continue;
            const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(directory, '*'));
            watcher.onDidChange(uri => this.changed(uri));
            watcher.onDidCreate(uri => this.changed(uri));
            watcher.onDidDelete(uri => this.changed(uri));
            this.watchers.set(key, watcher);
        }
        this.schedule();
    }

    private changed(uri: vscode.Uri) {
        const file = uriKey(uri);
        if (!this.files.has(file)) return;
        this.pending.add(file);
        this.schedule();
    }

    private schedule() {
        if (!this.panel.visible || !this.pending.size) return;
        clearTimeout(this.timer);
        this.timer = setTimeout(() => {
            if (!this.panel.visible) return;
            const changed = [...this.pending].filter(file => this.files.has(file));
            this.pending.clear();
            const sources = changed.flatMap(file => [...(this.files.get(file) ?? [])]);
            if (sources.length) {
                const revision = `${Date.now()}-${++this.revision}`;
                void this.panel.webview.postMessage({ type: 'refreshImages', content: { sources, revision } })
                    .then(delivered => {
                        if (delivered || this.disposed) return;
                        for (const file of changed) this.pending.add(file);
                    });
            }
        }, 150);
    }

    dispose() {
        this.disposed = true;
        clearTimeout(this.timer);
        this.visibility.dispose();
        for (const watcher of this.watchers.values()) watcher.dispose();
        this.watchers.clear();
    }
}
