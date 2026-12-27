import { takePreloaded } from '../../../../../src/file-refresh.js';
import { Handler } from '@/common/handler';
import { basename, extname } from 'path';
import * as vscode from 'vscode';
import { bytesToPayloadBuffer, isVirtualUri, readUriBytes } from '@/provider/handlers/officeContent';

const IMAGE_MIME: Record<string, string> = {
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.pjpeg': 'image/jpeg',
    '.pjp': 'image/jpeg',
    '.png': 'image/png',
    '.gif': 'image/gif',
    '.apng': 'image/apng',
    '.bmp': 'image/bmp',
    '.ico': 'image/x-icon',
    '.cur': 'image/x-icon',
    '.tif': 'image/tiff',
    '.tiff': 'image/tiff',
    '.heic': 'image/heic',
    '.heif': 'image/heif',
    '.webp': 'image/webp',
};

function getImageMime(filePath: string): string {
    const ext = extname(filePath).toLowerCase();
    return IMAGE_MIME[ext] ?? 'application/octet-stream';
}

async function loadVirtualImage(uri: vscode.Uri, initial?: Uint8Array): Promise<{ images: { title: string; ext: string; mime: string; buffer: Uint8Array }[]; current: number }> {
    const data = initial ?? await readUriBytes(uri);
    const ext = extname(uri.fsPath).toLowerCase();
    const mime = getImageMime(uri.fsPath);
    return {
        images: [{
            title: basename(uri.fsPath),
            ext,
            mime,
            buffer: bytesToPayloadBuffer(data),
        }],
        current: 0,
    };
}

async function loadFolderImages(uri: vscode.Uri, webview: vscode.Webview, initial?: Uint8Array) {
    const folderPath = vscode.Uri.joinPath(uri, '..');
    const [entries, cached] = await Promise.all([vscode.workspace.fs.readDirectory(folderPath), initial ?? takePreloaded(uri)]);
    const currentFile = basename(uri.fsPath);
    const files = entries.filter(([name, fileType]) =>
        fileType === vscode.FileType.File && isImage(name));
    const current = Math.max(0, files.findIndex(([name]) => name === currentFile));
    const nonce = Date.now().toString();
    const images = files.map(([name]) => ({
        ...(name === currentFile && cached ? { buffer: bytesToPayloadBuffer(cached), mime: getImageMime(name) } : {}),
        src: webview.asWebviewUri(vscode.Uri.joinPath(folderPath, name))
            .with({ query: `nonce=${nonce}` }).toString(),
        title: name,
    }));
    return { images, current };
}

export function isImage(fileName: string) {
    return /\.(jpg|png|gif|apng|bmp|ico|cur|jpeg|pjpeg|pjp|tif|tiff|heic|heif|webp)$/i.test(fileName);
}

export function handleImage(handler: Handler, uri: vscode.Uri, webview: vscode.Webview) {
    let preparedImagesPayload: any;
    const loadImagesPayload = async () => {
        try {
            return isVirtualUri(uri)
                ? await loadVirtualImage(uri, handler.takeBytes())
                : await loadFolderImages(uri, webview, handler.takeBytes());
        } catch (error) {
            return {
                images: [],
                current: 0,
                error: error instanceof Error ? error.message : 'Failed to read image',
            };
        }
    };
    const prepareInitialInlineImages = async () => {
        const payload = await loadImagesPayload();
        const hasBinary = Array.isArray(payload.images) && payload.images.some(
            (img: any) => ArrayBuffer.isView(img?.buffer) || (Array.isArray(img?.buffer) && img.buffer.length > 65536),
        );
        if (!hasBinary) {
            return payload;
        }
        preparedImagesPayload = payload;
        return undefined;
    };
    const sendImageList = async () => {
        if (preparedImagesPayload !== undefined) {
            const payload = preparedImagesPayload;
            preparedImagesPayload = undefined;
            handler.emit('images', payload);
            return;
        }
        handler.emit('images', await loadImagesPayload());
    };
    handler.onFileOpen(uri, sendImageList, 'images');
    handler.on('slideTitle', (title: string) => {
        handler.panel.title = title;
    });
    return { loadImagesPayload, prepareInitialInlineImages };
}
