import { clearImageRenderSource, hasOwnImageSourceSet, setImageRenderSource } from './imageRenderSource.js';

const schemeReg = /^[a-z][a-z0-9+.-]*:/i;

function isWorkspaceAbsoluteImagePath(src) {
    return typeof src === 'string' && src.startsWith('/') && !src.startsWith('//') && !schemeReg.test(src);
}

function resolveWorkspaceImagePath(src, workspaceBaseUrl) {
    const base = workspaceBaseUrl.replace(/\/$/, '');
    return `${base}${src}`;
}

function rewriteWorkspaceAbsoluteImages(root, workspaceBaseUrl) {
    if (!workspaceBaseUrl || !root) return;
    const rewrite = (img) => {
        const src = img.getAttribute('src');
        if (isWorkspaceAbsoluteImagePath(src)) {
            img.dataset.workspaceAbsoluteSrc = src;
            img.setAttribute('src', resolveWorkspaceImagePath(src, workspaceBaseUrl));
        } else if (img.dataset.workspaceAbsoluteSrc &&
            src !== resolveWorkspaceImagePath(img.dataset.workspaceAbsoluteSrc, workspaceBaseUrl)) {
            delete img.dataset.workspaceAbsoluteSrc;
        }
    };
    if (root instanceof HTMLImageElement) {
        rewrite(root);
    }
    root.querySelectorAll?.('img[src]').forEach(rewrite);
}

export function observeMarkdownImages(root, workspaceBaseUrl, handler) {
    if (!root) return;
    const origins = new Set([new URL(document.baseURI).origin]);
    if (workspaceBaseUrl) origins.add(new URL(workspaceBaseUrl).origin);
    const revisions = new Map();
    let lastSources = '';
    let manualRevision;
    let timer;

    const sync = () => {
        rewriteWorkspaceAbsoluteImages(root, workspaceBaseUrl);
        const sources = new Set();
        for (const image of root.querySelectorAll('img')) {
            const src = image.getAttribute('src');
            if (!src || hasOwnImageSourceSet(image) || image.closest('picture')) {
                clearImageRenderSource(image);
                continue;
            }
            let url;
            try {
                url = new URL(src, document.baseURI);
            } catch {
                clearImageRenderSource(image);
                continue;
            }
            if (!url || !origins.has(url.origin)) {
                clearImageRenderSource(image);
                continue;
            }
            const key = url.origin + url.pathname;
            sources.add(key);
            const revision = revisions.get(key) ?? manualRevision;
            if (revision) {
                url.searchParams.append('__file_editor_image_revision', revision);
                setImageRenderSource(image, url.href);
            } else {
                clearImageRenderSource(image);
            }
        }
        const current = [...sources].sort();
        const encoded = JSON.stringify(current);
        if (encoded !== lastSources) {
            lastSources = encoded;
            handler.emit('imageSources', current);
        }
    };

    const containsImage = node => node instanceof Element &&
        (node instanceof HTMLImageElement || node.querySelector('img'));
    const observer = new MutationObserver((mutations) => {
        if (!mutations.some(mutation => mutation.target instanceof HTMLImageElement ||
            Array.from(mutation.addedNodes).some(containsImage) ||
            Array.from(mutation.removedNodes).some(containsImage))) return;
        clearTimeout(timer);
        timer = setTimeout(sync, 50);
    });
    observer.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ['src', 'srcset'] });
    handler.on('refreshImages', ({ sources, revision }) => {
        for (const source of sources) revisions.set(source, revision);
        sync();
    });
    sync();
    return () => {
        manualRevision = String(Date.now());
        revisions.clear();
        sync();
    };
}

export function restoreWorkspaceBaseUrls(markdown, workspaceBaseUrl) {
    if (!workspaceBaseUrl || typeof markdown !== 'string') return markdown;
    return markdown.split(workspaceBaseUrl.replace(/\/$/, '')).join('');
}

export function readMarkdownWithOriginalImagePaths(editor, root, workspaceBaseUrl) {
    const rewrittenImages = Array.from(root?.querySelectorAll?.('img[data-workspace-absolute-src]') ?? []);
    try {
        for (const img of rewrittenImages) {
            img.setAttribute('src', img.dataset.workspaceAbsoluteSrc);
        }
        return restoreWorkspaceBaseUrls(editor?.getValue(), workspaceBaseUrl);
    } finally {
        rewriteWorkspaceAbsoluteImages(root, workspaceBaseUrl);
    }
}

export function createMarkdownValueReader(getEditor, workspaceBaseUrl) {
    return () => readMarkdownWithOriginalImagePaths(
        getEditor?.(),
        document.getElementById('vditor'),
        workspaceBaseUrl,
    );
}
