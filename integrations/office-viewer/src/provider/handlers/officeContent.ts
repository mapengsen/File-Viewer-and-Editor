import { takePreloaded, readPreviewFile } from '../../../../../src/file-refresh.js';
import { spawn } from 'child_process';
import { basename, dirname, extname, isAbsolute, relative } from 'path';
import { extensions, Uri, workspace, type Webview } from 'vscode';
import { isWebExtensionHost } from '@/common/extensionHost';

export function isVirtualUri(uri: Uri): boolean {
    return uri.scheme !== 'file';
}

/** 与 markdown documentCacheId 一致，用于 webview localStorage 键前缀 */
export function buildDocumentCacheId(uri: Uri): string {
    return `${uri.scheme}:${uri.toString()}`;
}

interface GitUriQuery {
    path: string;
    ref: string;
    submoduleOf?: string;
}

interface GitRepository {
    rootUri: Uri;
}

interface GitApi {
    repositories: ReadonlyArray<GitRepository>;
    getRepository(uri: Uri): GitRepository | null;
    getRepositoryRoot(uri: Uri): Promise<Uri | null>;
}

interface GitExtensionExports {
    getAPI(version: 1): GitApi;
}

async function getGitApi(): Promise<GitApi | null> {
    const extension = extensions.getExtension<GitExtensionExports>('vscode.git');
    if (!extension) {
        return null;
    }
    if (!extension.isActive) {
        try {
            await extension.activate();
        } catch {
            return null;
        }
    }
    return extension.exports?.getAPI(1) ?? null;
}

async function findRepoRoot(gitUri: Uri, gitPath: string, filePath: string): Promise<string> {
    const api = await getGitApi();
    if (api) {
        const repo = api.getRepository(gitUri);
        if (repo?.rootUri.scheme === 'file') {
            return repo.rootUri.fsPath;
        }
        const rootUri = await api.getRepositoryRoot(gitUri);
        if (rootUri?.scheme === 'file') {
            return rootUri.fsPath;
        }
        for (const candidate of api.repositories) {
            if (candidate.rootUri.scheme !== 'file') {
                continue;
            }
            const repoRelative = relative(candidate.rootUri.fsPath, filePath);
            if (repoRelative && !repoRelative.startsWith('..') && !isAbsolute(repoRelative)) {
                return candidate.rootUri.fsPath;
            }
        }
    }
    return findRepoRootFromDisk(gitPath, filePath);
}

async function findRepoRootFromDisk(gitPath: string, filePath: string): Promise<string> {
    const cwd = dirname(filePath);
    const root = await spawnGitBinary(gitPath, cwd, ['rev-parse', '--show-toplevel']);
    return new TextDecoder().decode(root).trim();
}

function spawnGitBinary(gitPath: string, cwd: string, args: string[]): Promise<Uint8Array> {
    return new Promise((resolve, reject) => {
        const child = spawn(gitPath, args, { cwd });
        const stdout: Buffer[] = [];
        const stderr: Buffer[] = [];
        child.stdout?.on('data', (chunk: Buffer) => stdout.push(chunk));
        child.stderr?.on('data', (chunk: Buffer) => stderr.push(chunk));
        child.on('error', reject);
        child.on('close', (code) => {
            if (code !== 0) {
                const message = Buffer.concat(stderr).toString('utf8').trim();
                reject(new Error(message || `git exited with code ${code}`));
                return;
            }
            resolve(new Uint8Array(Buffer.concat(stdout)));
        });
    });
}

function resolveGitPath(): string {
    return workspace.getConfiguration('git').get<string>('path') ?? 'git.exe';
}

/** ref 末尾单独的 ^ 与后面的 :path 拼接时，部分环境下解析会失败，^1 语义等价于 ^ */
function normalizeGitRef(ref: string): string {
    return ref.endsWith('^') ? `${ref}1` : ref;
}

function buildGitObjectSpec(ref: string, relativePath: string): string {
    if (!ref) {
        return `:${relativePath}`;
    }
    return `${normalizeGitRef(ref)}:${relativePath}`;
}

/** git scheme 经 VS Code FS 会走 --textconv，Windows 上二进制会被当文本处理 */
async function readGitUriBytes(uri: Uri): Promise<Uint8Array> {
    const { path: filePath, ref, submoduleOf } = JSON.parse(uri.query) as GitUriQuery;
    if (submoduleOf) {
        return workspace.fs.readFile(uri);
    }
    const gitPath = resolveGitPath();
    const repoRoot = await findRepoRoot(uri, gitPath, filePath);
    const relativePath = relative(repoRoot, filePath).replace(/\\/g, '/');
    return spawnGitBinary(gitPath, repoRoot, ['show', buildGitObjectSpec(ref, relativePath)]);
}

export async function readUriBytes(uri: Uri): Promise<Uint8Array> {
    if (uri.scheme === 'git' && !isWebExtensionHost() && process.platform === 'win32' && (
        ['.pdf', '.docx'].includes(extname(uri.fsPath).toLowerCase())
    )) {
        try {
            return await readGitUriBytes(uri);
        } catch {
            return workspace.fs.readFile(uri);
        }
    }
    return readPreviewFile(uri);
}

export async function readUriText(uri: Uri): Promise<string> {
    const data = await readUriBytes(uri);
    return new TextDecoder('utf-8').decode(data);
}

// Keep the payload binary across the extension/webview boundary. Never expose
// a pooled Buffer's unrelated bytes or let JSON expand the file into numbers.
export function bytesToPayloadBuffer(data: Uint8Array): Uint8Array {
    if (data.buffer instanceof ArrayBuffer && data.byteLength === data.buffer.byteLength) {
        return new Uint8Array(data.buffer);
    }
    return new Uint8Array(data);
}

export async function loadOfficePayload(uri: Uri, webview: Webview, readOnly: boolean, initial?: Uint8Array) {
    const nonce = Date.now();
    const ext = extname(uri.fsPath);
    const base = { ext, fileName: basename(uri.fsPath), documentCacheId: buildDocumentCacheId(uri), readOnly, nonce };
    if (ext.toLowerCase() === '.svg') {
        return { ...base, scheme: uri.scheme, path: uri.fsPath, content: initial ? new TextDecoder().decode(initial) : await readUriText(uri) };
    }
    const cached = initial ?? await takePreloaded(uri);
    if (cached) {
        // Send a typed array, avoiding a second webview fetch or a JSON array of bytes.
        const path = isVirtualUri(uri) ? uri.toString() : webview.asWebviewUri(uri).toString();
        return { ...base, path, buffer: bytesToPayloadBuffer(cached) };
    }
    if (isVirtualUri(uri)) {
        const buffer = bytesToPayloadBuffer(await readUriBytes(uri));
        return { ...base, scheme: uri.scheme, path: uri.toString(), buffer };
    }
    // Keep the document cache key stable, but request fresh bytes from the webview.
    const resource = webview.asWebviewUri(uri);
    const query = [resource.query, 'v=' + nonce].filter(Boolean).join('&');
    return { ...base, path: resource.with({ query }).toString() };
}
