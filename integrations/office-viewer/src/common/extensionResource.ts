import * as vscode from 'vscode';
import { readFile } from 'node:fs/promises';

const extensionTextCache = new Map<string, Promise<string>>();

export function getExtensionUri(context: vscode.ExtensionContext): vscode.Uri {
    return context.extensionUri ?? vscode.Uri.file(context.extensionPath);
}

export function extensionResource(context: vscode.ExtensionContext, ...segments: string[]): vscode.Uri {
    return vscode.Uri.joinPath(getExtensionUri(context), ...segments);
}

export function readExtensionText(context: vscode.ExtensionContext, ...segments: string[]): Promise<string> {
    const resource = extensionResource(context, ...segments);
    const cacheKey = resource.toString();
    let pending = extensionTextCache.get(cacheKey);
    if (!pending) {
        // Read bundled assets in the extension host, without a workbench round trip.
        const read = resource.scheme === 'file'
            ? readFile(resource.fsPath, 'utf8')
            : Promise.resolve(vscode.workspace.fs.readFile(resource)).then(bytes => new TextDecoder().decode(bytes));
        pending = read.catch(error => {
            extensionTextCache.delete(cacheKey);
            throw error;
        });
        extensionTextCache.set(cacheKey, pending);
    }
    return pending;
}

export function getExtensionResourceRoots(context: vscode.ExtensionContext): vscode.Uri[] {
    return [getExtensionUri(context)];
}
