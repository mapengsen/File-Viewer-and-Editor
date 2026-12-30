const selector = '[data-type="wikilink"], [data-type="wikilink-embed"]';
const BLOCK_COPY_TAGS = new Set([
    'P', 'DIV', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6',
    'LI', 'UL', 'OL', 'BLOCKQUOTE', 'PRE',
    'TABLE', 'THEAD', 'TBODY', 'TFOOT', 'TR', 'TD', 'TH', 'HR',
]);
const INLINE_FORMAT_TAGS = new Set([
    'STRONG', 'B', 'EM', 'I', 'S', 'DEL', 'STRIKE', 'MARK', 'U', 'SUB', 'SUP', 'A',
]);
const IR_INLINE_DATA_TYPES = new Set([
    'strong', 'em', 's', 'strike', 'mark', 'a', 'inline-code',
]);

const covers = (range: Range, node: Node) => {
    const contents = document.createRange();
    contents.selectNodeContents(node);
    return range.compareBoundaryPoints(Range.START_TO_START, contents) <= 0
        && range.compareBoundaryPoints(Range.END_TO_END, contents) >= 0;
};

const copyLinkText = (link: HTMLElement, fragment: HTMLElement, range: Range) => {
    const display = link.querySelector('.vditor-wikilink__display');
    const source = link.querySelector('.vditor-wikilink__source, [data-newline="1"]');
    // A fully selected rendered label represents the complete link, including its alias.
    if (covers(range, link) || (display && !link.classList.contains('vditor-ir__node--expand')
        && covers(range, display) && range.intersectsNode(display))) {
        const markers = link.querySelectorAll('.vditor-ir__marker');
        return (markers[0]?.textContent || '') + (source?.textContent || display?.textContent || '')
            + (markers[markers.length - 1]?.textContent || '');
    }
    if (display && !link.classList.contains('vditor-ir__node--expand')) {
        return fragment.querySelector('.vditor-wikilink__display')?.textContent || fragment.textContent || '';
    }
    fragment.querySelectorAll('.vditor-wikilink__display').forEach(node => node.remove());
    return fragment.textContent || '';
};

const isBlockBoundary = (element: HTMLElement, editor: HTMLElement) => {
    return element === editor
        || element.getAttribute('data-block') === '0'
        || element.classList.contains('vditor-wysiwyg__block')
        || BLOCK_COPY_TAGS.has(element.tagName);
};

const isInlineFormatAncestor = (element: HTMLElement, mode: 'wysiwyg' | 'ir') => {
    if (element.hasAttribute('data-file-editor-color')) {
        return true;
    }
    if (element.tagName === 'SUP' && element.getAttribute('data-type') === 'footnotes-ref') {
        return false;
    }
    if (element.tagName === 'A' && !element.hasAttribute('href')) {
        return false;
    }
    if (INLINE_FORMAT_TAGS.has(element.tagName)) {
        return true;
    }
    if (mode === 'ir' && element.classList.contains('vditor-ir__node')) {
        const dataType = element.getAttribute('data-type') || '';
        return IR_INLINE_DATA_TYPES.has(dataType);
    }
    return false;
};

const wrapWithIrNodeMarkers = (
    ancestor: HTMLElement,
    childInAncestor: Node | null,
    content: DocumentFragment,
): DocumentFragment => {
    const wrapper = ancestor.cloneNode(false) as HTMLElement;
    const alreadyHasMarkers = !!content.querySelector('.vditor-ir__marker');
    if (alreadyHasMarkers || !childInAncestor || childInAncestor.parentNode !== ancestor) {
        wrapper.appendChild(content);
    } else {
        const siblings = Array.from(ancestor.childNodes);
        const childIndex = siblings.indexOf(childInAncestor as ChildNode);
        for (let i = 0; i < childIndex; i++) {
            const node = siblings[i];
            if (node instanceof HTMLElement && node.classList.contains('vditor-ir__marker')) {
                wrapper.appendChild(node.cloneNode(true));
            }
        }
        wrapper.appendChild(content);
        for (let i = childIndex + 1; i < siblings.length; i++) {
            const node = siblings[i];
            if (node instanceof HTMLElement && node.classList.contains('vditor-ir__marker')) {
                wrapper.appendChild(node.cloneNode(true));
            }
        }
    }
    const result = document.createDocumentFragment();
    result.appendChild(wrapper);
    return result;
};

// cloneContents omits the link wrapper when both endpoints are inside its label.
// Normalize complete links to Markdown and partial selections to the selected text.
export const cloneWikilinkCopyContents = (range: Range, editor: HTMLElement): DocumentFragment => {
    const fragment = range.cloneContents();
    const ancestor = range.commonAncestorContainer.nodeType === Node.ELEMENT_NODE
        ? range.commonAncestorContainer as HTMLElement : range.commonAncestorContainer.parentElement;
    const link = ancestor?.closest<HTMLElement>(selector);
    if (link && editor.contains(link)) {
        const container = document.createElement('div');
        container.appendChild(fragment);
        const text = copyLinkText(link, container, range);
        const result = document.createDocumentFragment();
        result.appendChild(document.createTextNode(text));
        return result;
    }
    const originals = Array.from(editor.querySelectorAll<HTMLElement>(selector))
        .filter(node => range.intersectsNode(node));
    const copies = Array.from(fragment.querySelectorAll<HTMLElement>(selector));
    copies.forEach((copy, index) => {
        const original = originals[index];
        if (original) {
            copy.replaceWith(document.createTextNode(copyLinkText(original, copy, range)));
        }
    });
    return fragment;
};

// Preserve enclosing inline formatting (colors, highlights, bold, italic, links, IR markers)
// that range.cloneContents() omits when both range endpoints lie inside an inline wrapper.
export const cloneFormattedCopyContents = (
    range: Range,
    editor: HTMLElement,
    mode: 'wysiwyg' | 'ir' = 'wysiwyg',
): DocumentFragment => {
    let current = cloneWikilinkCopyContents(range, editor);
    const common = range.commonAncestorContainer;
    const startElement = common.nodeType === Node.ELEMENT_NODE
        ? common as HTMLElement : common.parentElement;
    if (!startElement || !editor.contains(startElement)) {
        return current;
    }
    const wikilink = startElement.closest<HTMLElement>(selector);
    let cursor: HTMLElement | null = wikilink && editor.contains(wikilink)
        ? wikilink.parentElement : startElement;
    let prevNode: Node | null = wikilink && editor.contains(wikilink)
        ? wikilink : (common.nodeType === Node.TEXT_NODE ? common : null);

    while (cursor && editor.contains(cursor) && !isBlockBoundary(cursor, editor)) {
        if (isInlineFormatAncestor(cursor, mode)) {
            if (mode === 'ir' && cursor.classList.contains('vditor-ir__node')) {
                current = wrapWithIrNodeMarkers(cursor, prevNode, current);
            } else {
                const wrapper = cursor.cloneNode(false) as HTMLElement;
                wrapper.appendChild(current);
                const next = document.createDocumentFragment();
                next.appendChild(wrapper);
                current = next;
            }
        }
        prevNode = cursor;
        cursor = cursor.parentElement;
    }
    return current;
};

let lastCutPlainText: string | null = null;

export const recordClipboardAction = (isCut: boolean, plainText: string) => {
    lastCutPlainText = isCut && plainText ? plainText : null;
};

export const isRecentCutPlainText = (plainText: string): boolean => {
    return lastCutPlainText !== null && plainText === lastCutPlainText;
};

export const buildRichCopyHtml = (renderedHtml: string, hasBlockElements: boolean, isCut = false): string => {
    const trimmed = renderedHtml.trim();
    if (!trimmed) {
        return '';
    }
    const container = document.createElement('div');
    container.innerHTML = trimmed;
    let inner = container.innerHTML;
    if (!hasBlockElements && container.children.length === 1 && container.firstElementChild?.tagName === 'P') {
        const onlyP = container.firstElementChild;
        const onlyWhitespaceOutside = Array.from(container.childNodes).every(
            node => node === onlyP || (node.nodeType === Node.TEXT_NODE && !node.textContent?.trim()),
        );
        if (onlyWhitespaceOutside) {
            inner = onlyP.innerHTML;
        }
    }
    const cutAttr = isCut ? ' data-file-editor-cut="1"' : '';
    return `<div data-vscode-file-editor-copy="" data-vditor-copy="1"${cutAttr}>${inner}</div>`;
};

export const hasCopyBlockElements = (container: HTMLElement): boolean => {
    return !!container.querySelector('p, h1, h2, h3, h4, h5, h6, ul, ol, li, blockquote, pre, table, hr');
};
