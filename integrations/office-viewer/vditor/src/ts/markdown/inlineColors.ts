import {recordHistoryChange, recordHistoryPosition} from "../util/instantHistory";

const colorAttribute = "data-file-editor-color";
const colorSelector = "[" + colorAttribute + "]";
const hex = /^#[0-9a-f]{6}$/i;
const colorSpan = /<span style="((?:(?:color|background-color):#[0-9a-f]{6};?){1,2})">([^<>]*)<\/span>/gi;
const literalContext = "pre, code, [data-type='code-block'], [data-type='html-block']";

type ColorProperty = "color" | "background-color";
type Colors = Partial<Record<ColorProperty, string>>;
type Region = { text: Text; start: number; end: number };

const editorTemplate = (html: string) => {
    const template = document.createElement("template");
    template.innerHTML = html;
    return template;
};

function textNodes(root: Node): Text[] {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const nodes: Text[] = [];
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        nodes.push(node as Text);
    }
    return nodes;
}

function colorsFor(node: Text): Colors {
    const colors: Colors = {};
    for (let parent = node.parentElement; parent; parent = parent.parentElement) {
        if (!parent.hasAttribute(colorAttribute)) continue;
        for (const part of (parent.getAttribute("style") || "").split(";")) {
            const [property, value] = part.split(":").map(item => item.trim());
            if ((property === "color" || property === "background-color") && !colors[property] && hex.test(value)) {
                colors[property] = value;
            }
        }
    }
    return colors;
}

function styleText(colors: Colors): string {
    return Object.entries(colors).map(([property, value]) => property + ":" + value).join(";");
}

function colorElement(style: string): HTMLSpanElement {
    const span = document.createElement("span");
    span.setAttribute(colorAttribute, "");
    span.setAttribute("style", style);
    return span;
}

function colorMarkdown(style: string, text: string): string {
    const escaped = text.replace(/[&<>\x5c\x60*_~[\]!|]/g, character => "&#" + character.charCodeAt(0) + ";");
    return '<span style="' + style + '">' + escaped + "</span>";
}

let serial = 0;

// Lute treats raw span tags as read-only HTML. Carry the supported colors across its conversions as text,
// then restore editable spans in the canvas and standard inline HTML in the Markdown file.
function withColorTokens(value: string, input: "markdown" | "editor", output: "markdown" | "editor" | "html", convert: (value: string) => string): string {
    if (input === "editor" && !value.includes(colorAttribute)) return convert(value);
    let prefix: string;
    do { prefix = "VditorInlineColorToken" + (++serial) + "N"; } while (value.includes(prefix));
    const tokens = new Map<string, { source: string; style: string; text: string }>();
    const protect = (source: string, style: string, text: string) => {
        const token = prefix + tokens.size + "End";
        tokens.set(token, {source, style, text});
        return token;
    };
    if (input === "markdown") {
        value = value.replace(colorSpan, (source, style: string, encoded: string) =>
            protect(source, style, editorTemplate(encoded).content.textContent || ""));
    } else {
        const template = editorTemplate(value);
        for (const node of textNodes(template.content)) {
            const style = styleText(colorsFor(node));
            if (style && node.data.trim()) {
                const plain = node.data.replace(/\u200b/g, "");
                node.data = protect(colorMarkdown(style, plain), style, plain);
            }
        }
        for (const span of template.content.querySelectorAll(colorSelector)) {
            span.replaceWith(...span.childNodes);
        }
        value = template.innerHTML;
    }
    const result = convert(value);
    if (!tokens.size) return result;
    const pattern = new RegExp(prefix + "\\d+End", "g");
    const sourceFor = (token: string) => tokens.get(token)?.source ?? token;
    if (output === "markdown") return result.replace(pattern, sourceFor);
    // Restore literals too, such as colored markup shown as an example in a code block.
    const template = editorTemplate(result);
    for (const node of textNodes(template.content)) {
        if (!node.data.includes(prefix)) continue;
        if (node.parentElement?.closest(literalContext)) {
            node.data = node.data.replace(pattern, sourceFor);
            continue;
        }
        const fragment = document.createDocumentFragment();
        let end = 0;
        for (const match of node.data.matchAll(pattern)) {
            const token = tokens.get(match[0]);
            if (!token) continue;
            fragment.append(node.data.slice(end, match.index));
            const span = colorElement(token.style);
            if (output === "html") span.removeAttribute(colorAttribute);
            span.textContent = token.text;
            fragment.append(span);
            end = match.index + match[0].length;
        }
        fragment.append(node.data.slice(end));
        node.replaceWith(fragment);
    }
    for (const element of template.content.querySelectorAll("*")) {
        for (const attr of element.attributes) {
            if (attr.value.includes(prefix)) attr.value = attr.value.replace(pattern, sourceFor);
        }
    }
    return template.innerHTML;
}

export function bindInlineColorRendering(lute: Lute) {
    const wrap = (method: keyof Lute, input: "markdown" | "editor", output: "markdown" | "editor" | "html") => {
        const original = (lute[method] as (value: string) => string).bind(lute);
        (lute[method] as (value: string) => string) = value => withColorTokens(value, input, output, original);
    };
    for (const method of ["Md2VditorDOM", "Md2VditorIRDOM"] as const) wrap(method, "markdown", "editor");
    for (const method of ["SpinVditorDOM", "SpinVditorIRDOM"] as const) wrap(method, "editor", "editor");
    for (const method of ["VditorDOM2Md", "VditorIRDOM2Md"] as const) wrap(method, "editor", "markdown");
    for (const method of ["VditorDOM2HTML", "VditorIRDOM2HTML"] as const) wrap(method, "editor", "html");
}

export function applyInlineColor(vditor: IVditor, range: Range, property: ColorProperty, value: string): boolean {
    if (range.collapsed || !hex.test(value)) return false;
    const editor = vditor[vditor.currentMode].element;
    if (!editor.contains(range.commonAncestorContainer)) return false;
    recordHistoryPosition(vditor);
    const regions: Region[] = [];
    for (const text of textNodes(range.commonAncestorContainer.nodeType === Node.TEXT_NODE
        ? range.commonAncestorContainer.parentNode ?? editor : range.commonAncestorContainer)) {
        const blocked = text.parentElement?.closest(
            literalContext + ", [contenteditable='false'], .vditor-ir__marker, .vditor-ir__preview"
        );
        if (!range.intersectsNode(text) || (blocked && blocked !== editor && editor.contains(blocked))) continue;
        const left = text === range.startContainer ? range.startOffset : 0;
        const right = text === range.endContainer ? range.endOffset : text.length;
        const selected = text.data.slice(left, right);
        const visible = selected.replace(/^[\s\u200b]+|[\s\u200b]+$/g, "");
        if (!visible) continue;
        const start = left + selected.indexOf(visible);
        regions.push({text, start, end: start + visible.length});
    }
    if (!regions.length) return false;

    const selection = document.createRange();
    for (const [index, {text, start, end}] of regions.entries()) {
        const colors = colorsFor(text);
        colors[property] = value;
        if (end < text.length) text.splitText(end);
        const selected = start ? text.splitText(start) : text;
        const parent = selected.parentElement;
        if (parent?.hasAttribute(colorAttribute) && !parent.childElementCount && parent.textContent === selected.data) {
            parent.setAttribute("style", styleText(colors));
        } else {
            const span = colorElement(styleText(colors));
            selected.replaceWith(span);
            span.append(selected);
        }
        if (index === 0) selection.setStart(selected, 0);
        if (index === regions.length - 1) selection.setEnd(selected, selected.length);
    }
    editor.focus({preventScroll: true});
    document.getSelection()?.removeAllRanges();
    document.getSelection()?.addRange(selection);
    recordHistoryChange(vditor);
    return true;
}
