// Decorate text that Lute has left literal, including entity-encoded Markdown
// inside a color span. Native links already have their own editable DOM.
export const webLinkAttribute = "data-file-editor-web-link";
const excluded = [
    "a", "pre", "code", "kbd", "samp", "script", "style", "[contenteditable=false]",
    "[data-type=a]", "[data-type=link-ref]", "[data-type=wikilink]", "[data-type=math-inline]",
    "[data-type=html-inline]", "[data-type=html-block]", "[data-type=code-block]",
    ".vditor-ir__marker", ".vditor-ir__preview", ".vditor-wysiwyg__preview",
].join(",");

export const hasWebURL = (value: string) => /https?:\/\//i.test(value);

// Lute puts escaped brackets in separate spans. Rejoin just the delimiters
// of a web link before scanning the text, not other Markdown escapes.
export function joinEscapedLinks(root: DocumentFragment) {
    let joined = false;
    for (const open of root.querySelectorAll("span[data-type='backslash']")) {
        if (open.textContent !== "\\[" || open.closest(excluded)) continue;
        const label = open.nextSibling;
        if (!(label instanceof Text)) continue;
        const close = label.nextSibling;
        if (close instanceof Element && close.matches("span[data-type='backslash']") &&
            close.textContent === "\\]" && /^\(https?:\/\//i.test(close.nextSibling?.textContent || "")) {
            close.replaceWith("\\]");
        } else if (!/^[^\[\]\n]+\]\(https?:\/\//i.test(label.data)) {
            continue;
        }
        open.replaceWith("\\[");
        joined = true;
    }
    if (joined) root.normalize();
}

function trimmedURL(value: string) {
    // Keep balanced parentheses in a path but leave prose punctuation outside.
    let depth = 0;
    for (let i = 0; i < value.length; i++) {
        if (value[i] === "(") depth++;
        if (value[i] === ")") {
            if (depth === 0) return value.slice(0, i);
            depth--;
        }
    }
    return value.replace(/[.,;:!?]+$/, "");
}

function makeLink(url: string, label: string, kind: string) {
    try {
        const parsed = new URL(url);
        if (!/^https?:$/.test(parsed.protocol) || !parsed.hostname) return;
    } catch {
        return;
    }
    const a = document.createElement("a");
    a.setAttribute("href", url);
    a.setAttribute(webLinkAttribute, kind);
    a.textContent = label;
    return a;
}

// A colored run can also contain math and emphasis. Pass only the text
// between URLs to the inline renderer so URLs never become HTML input.
export function renderWebText(text: string, render: (part: string) => Node) {
    const pattern = /\x60[^\x60\n]*\x60|!?(\\?)\[([^\[\]\n]+?)(\\?)\]\((https?:\/\/(?:[^\s<>()]|\([^\s<>()]*\))+)\)|https?:\/\/[^\s<>"'\x60\[\]{}\\\u200b。，、；：！？（）【】《》“”‘’]+/gi;
    const fragment = document.createDocumentFragment();
    let end = 0;
    for (const match of text.matchAll(pattern)) {
        if (match[0].startsWith("!") || match[0].startsWith("\x60")) continue;
        const [source, left, label, right, destination] = match;
        const url = destination || trimmedURL(source);
        // Keep each original bracket escape, including partially escaped links.
        const link = makeLink(url, label || url, destination ? left + "[" + right + "]" : "bare");
        if (!link) continue;
        if (match.index > end) fragment.append(render(text.slice(end, match.index)));
        fragment.append(link);
        end = match.index + (destination ? source.length : url.length);
    }
    if (!end) return;
    if (end < text.length) fragment.append(render(text.slice(end)));
    return fragment;
}

export function linkifyTextNode(node: Text) {
    if (!hasWebURL(node.data) || node.parentElement?.closest(excluded)) return;
    const fragment = renderWebText(node.data, part => document.createTextNode(part));
    if (!fragment) return;
    // Obsidian mode may split the fragment off a bare URL as a tag.
    const tag = node.nextSibling;
    const last = fragment.lastChild;
    if (last instanceof HTMLAnchorElement && last.getAttribute(webLinkAttribute) === "bare" &&
        tag instanceof Element && tag.matches('[data-type="obsidian-tag"]')) {
        last.append(tag.textContent);
        last.setAttribute("href", last.textContent);
        tag.remove();
    }
    node.replaceWith(fragment);
}

export function restoreWebLinks(root: DocumentFragment) {
    for (const a of root.querySelectorAll("a[" + webLinkAttribute + "]")) {
        const kind = a.getAttribute(webLinkAttribute);
        if (kind === "bare") {
            a.replaceWith(...a.childNodes);
        } else {
            const open = kind.startsWith("\\[") ? "\\[" : "[";
            const close = kind.endsWith("\\]") ? "\\]" : "]";
            a.replaceWith(open, ...a.childNodes, close + "(" + a.getAttribute("href") + ")");
        }
    }
    root.normalize();
}
