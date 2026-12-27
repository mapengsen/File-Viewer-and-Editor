export interface OfficeOpenPayload {
    path?: string;
    buffer?: number[] | Uint8Array;
    content?: string;
    error?: string;
}

const prefetchedBuffers = new Map<string, Promise<ArrayBuffer>>();

export function prefetchOfficeBuffer(payload?: OfficeOpenPayload | null): void {
    if (!payload || payload.error || payload.buffer || typeof payload.content === 'string') {
        return;
    }
    const url = payload.path;
    if (!url || prefetchedBuffers.has(url) || !/^(?:https?:|vscode-webview:)/i.test(url)) {
        return;
    }
    const request = fetch(url).then((response) => {
        if (!response.ok) {
            throw new Error(`Failed to fetch (${response.status})`);
        }
        return response.arrayBuffer();
    });
    // Suppress unhandled rejection until loadOfficeBuffer awaits it
    request.catch(() => {});
    prefetchedBuffers.set(url, request);
}

export function arrayBufferFromPayload(payload: OfficeOpenPayload): ArrayBuffer {
    if (payload.error) {
        throw new Error(payload.error);
    }
    if (payload.buffer instanceof Uint8Array) {
        if (!payload.buffer.byteLength) {
            throw new Error('Empty file content');
        }
        return payload.buffer.byteOffset === 0 && payload.buffer.byteLength === payload.buffer.buffer.byteLength
            ? (payload.buffer.buffer as ArrayBuffer)
            : payload.buffer.slice().buffer;
    }
    if (!payload.buffer?.length) {
        throw new Error('Empty file content');
    }
    return new Uint8Array(payload.buffer).buffer;
}

export async function loadOfficeBuffer(payload: OfficeOpenPayload): Promise<ArrayBuffer> {
    if (payload.buffer) {
        return arrayBufferFromPayload(payload);
    }
    if (!payload.path) {
        throw new Error(payload.error ?? 'No file path');
    }
    const prefetched = prefetchedBuffers.get(payload.path);
    if (prefetched) {
        prefetchedBuffers.delete(payload.path);
        return prefetched;
    }
    const response = await fetch(payload.path);
    if (!response.ok) {
        throw new Error(`Failed to fetch (${response.status})`);
    }
    return response.arrayBuffer();
}
