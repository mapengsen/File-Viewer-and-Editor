import {escapedVariable, renderEscapedVariables, restoreEscapedVariables} from "./escapedVariables";
import {hasWebURL, joinEscapedLinks, linkifyTextNode, renderWebText, restoreWebLinks, webLinkAttribute} from "./webLinks";
import {recordHistoryChange, recordHistoryPosition} from "../util/instantHistory";
import {getSelectionRangeInEditor} from "../util/selection";
import {colorMarkdown, isDefaultBlack, mapMarkdownRegions} from "./colorMarkdown";

const colorAttribute = "data-file-editor-color";
const colorSelector = "[" + colorAttribute + "]";
const colorSpan = /<span\s+style\s*=\s*(["'])([^"'<>]*)\1\s*>((?:[^<]|<(?!\/?span\b))*)<\/span\s*>/gi;
// Some copied captions have an extra layer of Markdown escaping around
// the generated color spans and their matching emphasis delimiters.
const escapedColorSpan = /((?:\\\*){0,2})\\<span\s+style\s*=\s*(["'])([^"'<>]*)\2\s*>([^<>]*?)(?:\\|&#92;)<\/span\s*>\1/gi;
const colorValue = /^(?:#[0-9a-f]{3,8}|[a-z]+|(?:rgb|rgba|hsl|hsla)\([\d.%+\-/ ,]+\))$/i;
const blockLiteralContext = "pre:not(.vditor-reset), [data-type='code-block'], [data-type='html-block'], .vditor-code-block--cm";
const literalContext = "pre, code, [data-type='code-block'], [data-type='html-block']";
const red = "#ff0000";
const redEditing = new WeakMap<IVditor, "on" | "release">();

type ColorProperty = "color" | "background-color";
type Colors = Partial<Record<ColorProperty, string>>;
type Region = { text: Text; start: number; end: number };

function isSupportedColor(property: ColorProperty, value: string) {
    return colorValue.test(value) && CSS.supports(property, value);
}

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

function parseColorStyle(style: string): Colors | undefined {
    const colors: Colors = {};
    for (const declaration of style.split(";")) {
        if (!declaration.trim()) continue;
        const match = declaration.match(/^\s*(color|background-color|background)\s*:\s*(.*?)\s*$/i);
        if (!match) return;
        const name = match[1].toLowerCase();
        const property = name === "color" ? "color" : "background-color";
        const value = property === "color" && isDefaultBlack(match[2]) ? "#000000" : match[2].toLowerCase();
        if (!isSupportedColor(property, value)) return;
        colors[property] = value;
    }
    return colors;
}

function colorsFor(node: Node): Colors {
    const colors: Colors = {};
    for (let parent = node.nodeType === Node.ELEMENT_NODE ? node as HTMLElement : node.parentElement; parent; parent = parent.parentElement) {
        const style = parent.getAttribute(colorAttribute);
        if (!style) continue;
        const own = parseColorStyle(style);
        if (!own) continue;
        for (const property of ["color", "background-color"] as const) {
            if (own[property]) colors[property] ??= own[property];
        }
    }
    return colors;
}

function styleText(colors: Colors): string {
    return Object.entries(colors).map(([property, value]) => property + ":" + value).join(";");
}

function setColorStyle(span: HTMLElement, style: string) {
    // An input pass strips transient inline styles before the editor DOM is rebuilt.
    span.setAttribute(colorAttribute, style);
    span.setAttribute("style", style);
}

function colorElement(style: string): HTMLSpanElement {
    const span = document.createElement("span");
    setColorStyle(span, style);
    return span;
}

function decodeColorText(encoded: string) {
    // Older files used decimal entities even for TeX. Never parse a literal
    // '<' in a formula or code sample as the beginning of an HTML element.
    let hasHtml = false;
    const text = mapMarkdownRegions(encoded, part => {
        if (part.includes("<")) {
            hasHtml = true;
            return part;
        }
        return part.includes("&") ? editorTemplate(part).content.textContent || "" : part;
    }, part => part.startsWith("$")
        ? part.replace(/&#(38|60|62|92|96|42|95|126|91|93|33|124);/g, (_, code) => String.fromCharCode(Number(code)))
        : part);
    return hasHtml ? undefined : text;
}

export function hasOnlyDefaultColorSpans(value: string) {
    if (!/<span\s+style/i.test(value)) return false;
    const rest = value.replace(colorSpan, (source, _quote: string, style: string, encoded: string) => {
        const colors = parseColorStyle(style);
        return colors && isDefaultBlack(colors.color) && !colors["background-color"] && !encoded.includes("<") ? "" : source;
    });
    return !rest.includes("<");
}

function defaultMarkdown(text: string, node: Text) {
    // Keep literal HTML, images and non-web link examples inert after reopening.
    const table = node.parentElement?.closest("td, th");
    return mapMarkdownRegions(text, part => {
        const plain = part.replace(/&(?=#?\w+;)/g, "&amp;")
            .replace(/<(?=\/?[a-z][\w-]*(?:\s[^<>]*)?\/?>|!|\?)/gi, "&lt;")
            .replace(/!\[|\[(?=[^\[\]\n]*\]\((?!https?:\/\/))/gi, match => match.replace("[", "&#91;"));
        return table ? plain.replace(/\|/g, "&#124;") : plain;
    });
}

type Convert = (value: string) => string;

// Color spans contain entity-escaped Markdown. Let the current editor mode
// build its own formula nodes, including the hidden TeX source used for editing.
function renderColoredText(span: HTMLElement, text: string, render: Convert) {
    span.textContent = text;
    if (!/\$[^\n$]+\$|\*[^*\n]+\*/.test(text)) return;

    // Keep leading list markers and surrounding whitespace inside one paragraph.
    const fragment = editorTemplate(render("(" + text + ")")).content;
    if (text.includes("\\*")) renderEscapedVariables(fragment);
    const p = fragment.firstElementChild;
    if (fragment.childElementCount !== 1 || p?.tagName !== "P" ||
        !p.querySelector("code[data-type='math-inline'], .language-math, strong, em")) return;
    // Never turn escaped HTML, links or images into active content.
    if (p.querySelector(":not(span, strong, em, s, mark, code[data-type='math-inline']), [data-type='html-inline']")) return;
    const first = p.firstChild;
    const last = p.lastChild;
    if (!(first instanceof Text) || !(last instanceof Text) || !first.data.startsWith("(") || !last.data.endsWith(")")) return;
    first.deleteData(0, 1);
    last.deleteData(last.length - 1, 1);
    span.replaceChildren(...p.childNodes);
}

function restoreColoredSource(root: DocumentFragment) {
    // Serialize a formula once, from its source code, never from KaTeX's
    // generated glyphs, CodeMirror UI or the instant-rendering markers.
    const formulas = root.querySelectorAll(colorSelector + " code[data-type='math-inline']");
    for (const code of formulas) {
        const container = code.parentElement;
        if (!container?.matches(".vditor-math-inline, [data-type='inline-node']")) continue;
        container.replaceWith("$" + (code.textContent || "").replace(/\u200b/g, "") + "$");
    }
    // Lute splits an escaped dollar into two DOM nodes. Join them before
    // identifying the boundaries of formulas and adjacent colored runs.
    const escapes = root.querySelectorAll(colorSelector + " span[data-type='backslash']");
    for (const escape of escapes) {
        if (escape.textContent === "\\$") escape.replaceWith("\\$");
    }
    if (formulas.length || escapes.length) root.normalize();
}

let serial = 0;

// Lute treats raw span tags as read-only HTML. Carry the supported colors across its conversions as text,
// then restore editable spans in the canvas and standard inline HTML in the Markdown file.
function withColorTokens(value: string, input: "markdown" | "editor", output: "markdown" | "editor" | "html", convert: Convert, render: Convert): string {
    const hasVariables = value.includes(escapedVariable);
    const hasColors = value.includes(colorAttribute);
    const hasLinks = value.includes(webLinkAttribute);
    if (input === "editor" && !hasColors && !hasVariables && !hasLinks && !hasWebURL(value) && !value.includes("\\*") &&
        !value.includes('data-type="backslash"')) return convert(value);
    let prefix: string;
    do { prefix = "VditorInlineColorToken" + (++serial) + "N"; } while (value.includes(prefix));
    let linkCaret: string | undefined;
    const tokens = new Map<string, { source: string; style: string; text: string }>();
    const protect = (source: string, style: string, text: string) => {
        const token = prefix + tokens.size + "End";
        tokens.set(token, {source, style, text});
        return token;
    };
    if (input === "markdown") {
        if (value.includes("\\<span")) {
            value = value.replace(escapedColorSpan, (source, markers: string, _quote: string, style: string, encoded: string) => {
                const colors = parseColorStyle(style);
                if (!colors || !isDefaultBlack(colors.color) || colors["background-color"]) return source;
                const text = decodeColorText(encoded.replace(/\\(&#\d+;)/g, "$1"));
                if (text === undefined) return source;
                const emphasis = markers.replace(/\\/g, "");
                return protect(source, styleText(colors), emphasis + text + emphasis);
            });
        }
        value = value.replace(colorSpan, (source, _quote: string, style: string, encoded: string) => {
            const colors = parseColorStyle(style);
            const normalized = colors && styleText(colors);
            if (!normalized) return source;
            const text = decodeColorText(encoded);
            return text === undefined ? source : protect(source, normalized, text);
        });
    } else if (hasColors || hasVariables || hasLinks) {
        const template = editorTemplate(value);
        // A real WBR would split a colored link into two independent Markdown runs.
        if (hasLinks && output === "editor") {
            const caret = template.content.querySelector("a[" + webLinkAttribute + "] wbr");
            if (caret) {
                linkCaret = prefix + "LinkCaret";
                caret.replaceWith(linkCaret);
            }
        }
        if (hasLinks) restoreWebLinks(template.content);
        if (hasVariables) restoreEscapedVariables(template.content, output === "html");
        if (hasColors) {
            restoreColoredSource(template.content);
            const runs = new Map<Text, string>();
            for (const node of textNodes(template.content)) {
                if (!node.data.trim() || node.parentElement?.closest(editorMarkers)) continue;
                const colors = colorsFor(node);
                if (!colors.color && !colors["background-color"]) continue;
                if (output === "markdown" && isDefaultBlack(colors.color)) delete colors.color;
                runs.set(node, styleText(colors));
            }
            for (const span of template.content.querySelectorAll(colorSelector)) {
                span.replaceWith(...span.childNodes);
            }
            // Only merge siblings after unwrapping the color spans. Never cross
            // a bold/italic boundary, link, table cell, or caret marker.
            for (const [node, style] of runs) {
                let plain = node.data;
                while (output === "markdown" && node.nextSibling instanceof Text && runs.get(node.nextSibling) === style) {
                    const next = node.nextSibling;
                    plain += next.data;
                    runs.delete(next);
                    next.remove();
                }
                plain = plain.replace(/\u200b/g, "");
                node.data = style ? protect(colorMarkdown(style, plain), style, plain) : defaultMarkdown(plain, node);
            }
        }
        value = template.innerHTML;
    }
    const result = convert(value);
    const hasEscapes = output === "editor" && result.includes('data-type="backslash"');
    const hasURLs = output !== "markdown" && hasWebURL(result);
    if (!tokens.size && !hasEscapes && !hasURLs && !linkCaret) return result;
    const pattern = new RegExp(prefix + "\\d+End", "g");
    const sourceFor = (token: string) => tokens.get(token)?.source ?? token;
    if (output === "markdown") return result.replace(pattern, sourceFor);
    // Restore literals too, such as colored markup shown as an example in a code block.
    const template = editorTemplate(result);
    if (hasEscapes) renderEscapedVariables(template.content);
    if (hasURLs) {
        if (hasEscapes) joinEscapedLinks(template.content);
        for (const node of textNodes(template.content)) linkifyTextNode(node);
    }
    if (!tokens.size && !linkCaret) return template.innerHTML;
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
            const links = hasWebURL(token.text) && !node.parentElement?.closest("a, [data-type='a']") &&
                renderWebText(token.text, part => {
                    const partSpan = document.createElement("span");
                    renderColoredText(partSpan, part, render);
                    const content = document.createDocumentFragment();
                    content.append(...partSpan.childNodes);
                    return content;
                });
            if (links) span.append(links);
            else renderColoredText(span, token.text, render);
            fragment.append(span);
            end = match.index + match[0].length;
        }
        fragment.append(node.data.slice(end));
        node.replaceWith(fragment);
    }
    for (const element of template.content.querySelectorAll("*")) {
        for (const attr of element.attributes) {
            if (attr.value.includes(prefix)) attr.value = attr.value.replace(pattern, sourceFor);
            if (linkCaret && attr.value.includes(linkCaret)) attr.value = attr.value.replace(linkCaret, "");
        }
    }
    if (linkCaret) {
        for (const node of textNodes(template.content)) {
            const index = node.data.indexOf(linkCaret);
            if (index === -1) continue;
            node.deleteData(index, linkCaret.length);
            node.splitText(index).before(document.createElement("wbr"));
            break;
        }
    }
    return template.innerHTML;
}

function normalizeRgbColor(value: string): string {
    const trimmed = value.trim().toLowerCase();
    const match = /^rgb\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)$/.exec(trimmed);
    if (!match) return trimmed;
    const hex = [match[1], match[2], match[3]]
        .map(part => Math.max(0, Math.min(255, Number(part))).toString(16).padStart(2, "0"))
        .join("");
    return "#" + hex;
}

function isIgnoredPasteColor(property: ColorProperty, value: string): boolean {
    if (!value || value === "transparent" || value === "inherit" || value === "initial" || value === "unset" || value === "currentcolor") {
        return true;
    }
    if (/^rgba\(\s*\d+\s*,\s*\d+\s*,\s*\d+\s*,\s*0(?:\.0+)?\s*\)$/i.test(value)) {
        return true;
    }
    if (property === "background-color") {
        const normalized = normalizeRgbColor(value);
        return normalized === "#ffffff" || normalized === "#fff" || normalized === "white";
    }
    return false;
}

function htmlColorsFor(node: Node, root: HTMLElement): Colors {
    const colors: Colors = {};
    for (let parent = node.nodeType === Node.ELEMENT_NODE ? node as HTMLElement : node.parentElement;
        parent && parent !== root;
        parent = parent.parentElement) {
        if (parent.hasAttribute("data-vscode-file-editor-copy")) continue;
        const explicitAttr = parent.getAttribute(colorAttribute);
        if (explicitAttr) {
            const own = parseColorStyle(explicitAttr);
            if (own) {
                for (const property of ["color", "background-color"] as const) {
                    if (own[property]) colors[property] ??= own[property];
                }
            }
        }
        const styleColor = parent.style?.color;
        if (!colors.color && styleColor && !isIgnoredPasteColor("color", styleColor)) {
            const normalized = normalizeRgbColor(styleColor);
            if (isSupportedColor("color", normalized)) colors.color = normalized;
        }
        if (!colors.color && parent.tagName === "FONT") {
            const fontColor = parent.getAttribute("color");
            if (fontColor && !isIgnoredPasteColor("color", fontColor)) {
                const normalized = normalizeRgbColor(fontColor);
                if (isSupportedColor("color", normalized)) colors.color = normalized;
            }
        }
        const styleBg = parent.style?.backgroundColor;
        if (!colors["background-color"] && styleBg && !isIgnoredPasteColor("background-color", styleBg)) {
            const normalized = normalizeRgbColor(styleBg);
            if (isSupportedColor("background-color", normalized)) colors["background-color"] = normalized;
        }
    }
    return colors;
}

export function withHtmlColorTokens(rawHtml: string, convert: (tokenizedHtml: string) => string): string {
    if (!rawHtml.trim()) return convert(rawHtml);
    const doc = new DOMParser().parseFromString(rawHtml, "text/html");
    if (!doc.body) return convert(rawHtml);
    let prefix: string;
    do { prefix = "VditorInlineColorToken" + (++serial) + "N"; } while (rawHtml.includes(prefix));
    const tokens = new Map<string, { source: string; style: string; text: string }>();
    const protect = (source: string, style: string, text: string) => {
        const token = prefix + tokens.size + "End";
        tokens.set(token, {source, style, text});
        return token;
    };
    for (const node of textNodes(doc.body)) {
        if (!node.data.trim() || node.parentElement?.closest(literalContext + ", script, style")) continue;
        const colors = htmlColorsFor(node, doc.body);
        if (isDefaultBlack(colors.color)) delete colors.color;
        const style = styleText(colors);
        if (style) {
            const plain = node.data.replace(/\u200b/g, "");
            node.data = protect(colorMarkdown(style, plain), style, plain);
        }
    }
    const result = convert(doc.body.innerHTML);
    if (!tokens.size) return result;
    const pattern = new RegExp(prefix + "\\d+End", "g");
    const sourceFor = (token: string) => tokens.get(token)?.source ?? token;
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
    const wysiwyg = lute.Md2VditorDOM.bind(lute);
    const ir = lute.Md2VditorIRDOM.bind(lute);
    const wrap = (method: keyof Lute, input: "markdown" | "editor", output: "markdown" | "editor" | "html") => {
        const original = (lute[method] as Convert).bind(lute);
        const parse = method.includes("IRDOM") ? ir : wysiwyg;
        const render = output === "html" ? (text: string) => original(parse(text)) : parse;
        (lute[method] as Convert) = value => withColorTokens(value, input, output, original, render);
    };
    for (const method of ["Md2VditorDOM", "Md2VditorIRDOM"] as const) wrap(method, "markdown", "editor");
    for (const method of ["SpinVditorDOM", "SpinVditorIRDOM"] as const) wrap(method, "editor", "editor");
    for (const method of ["VditorDOM2Md", "VditorIRDOM2Md"] as const) wrap(method, "editor", "markdown");
    for (const method of ["VditorDOM2HTML", "VditorIRDOM2HTML"] as const) wrap(method, "editor", "html");
}

const inlineFormat = [
    colorSelector, "b", "strong", "i", "em", "s", "strike", "del", "u", "mark", "sub",
    "sup:not([data-type='footnotes-ref'])",
    ".vditor-ir__node[data-type='strong']", ".vditor-ir__node[data-type='em']",
    ".vditor-ir__node[data-type='s']", ".vditor-ir__node[data-type='strike']",
    ".vditor-ir__node[data-type='mark']",
].join(", ");
const clearableInlineFormat = [
    inlineFormat,
    "code",
    "span[data-type='code']",
    "span[style]",
    ".vditor-ir__node[data-type='code']",
].join(", ");
const editorMarkers = ".vditor-ir__marker, .vditor-ir__preview";
const properties = ["color", "background-color"] as const;
const uncoloredInput = literalContext + ", [contenteditable='false'], [data-type='math-inline'], " + editorMarkers;

function paintText(text: Text, property: ColorProperty, value: string) {
    const colors = colorsFor(text);
    if (colors[property] === value) return;
    colors[property] = value;
    const parent = text.parentElement;
    if (parent?.hasAttribute(colorAttribute) && !parent.childElementCount && parent.textContent === text.data) {
        setColorStyle(parent, styleText(colors));
        return;
    }
    const span = colorElement(styleText(colors));
    text.replaceWith(span);
    span.append(text);
}

export function setRedEditing(vditor: IVditor, enabled: boolean) {
    redEditing.set(vditor, enabled ? "on" : "release");
}

export function paintPastedText(vditor: IVditor, html: string) {
    if (redEditing.get(vditor) !== "on") return html;
    const template = editorTemplate(html);
    for (const text of textNodes(template.content)) {
        if (text.data.trim() && !text.parentElement?.closest(uncoloredInput)) {
            paintText(text, "color", red);
        }
    }
    return template.innerHTML;
}

export function paintTypedText(vditor: IVditor, value: string, inputType = "insertText") {
    const mode = redEditing.get(vditor);
    if (!mode || !value?.trim() || !["insertText", "insertReplacementText", "insertCompositionText"].includes(inputType)) return;
    const editor = vditor[vditor.currentMode].element;
    const range = getSelectionRangeInEditor(editor);
    if (!range?.collapsed || !(range.startContainer instanceof Text)) return;
    const text = range.startContainer;
    const start = range.startOffset - value.length;
    const blocked = text.parentElement?.closest(uncoloredInput);
    if (start < 0 || text.data.slice(start, range.startOffset) !== value || (blocked && blocked !== editor)) return;
    // Keep the opening delimiter outside an inherited red span. Until Lute
    // creates a math node the unfinished formula is still an ordinary text node.
    const before = text.data.slice(0, start);
    const typingMath = mode === "on" && (value.includes("$") ||
        (before.includes("$") && (before.replace(/\\./g, "").match(/\$/g)?.length || 0) % 2 === 1));
    if (mode === "release") {
        redEditing.delete(vditor);
        if (colorsFor(text).color !== red) return;
    } else if (typingMath) {
        if (colorsFor(text).color !== red) return;
    } else if (colorsFor(text).color === red) {
        return;
    } else if (/^[#>*_~`|\[\]\\!+\-]+$/.test(value)) {
        // Let Markdown markers reach the editor parser as literal text.
        return;
    }

    if (range.startOffset < text.length) text.splitText(range.startOffset);
    const inserted = start ? text.splitText(start) : text;
    if (mode === "on" && !typingMath) paintText(inserted, "color", red);
    else releaseRed(inserted, editor);
    document.getSelection()?.setPosition(inserted, inserted.length);
}

function selectedRegions(editor: HTMLElement, range: Range, includeInlineCode = false): Region[] {
    const root = range.commonAncestorContainer;
    const regions: Region[] = [];
    const blockedSelector = (includeInlineCode ? blockLiteralContext : literalContext) +
        ", [contenteditable='false'], [data-type='math-inline'], " + editorMarkers;
    for (const text of textNodes(root.nodeType === Node.TEXT_NODE ? root.parentNode ?? editor : root)) {
        const blocked = text.parentElement?.closest(blockedSelector);
        if (!range.intersectsNode(text) || (blocked && blocked !== editor && editor.contains(blocked))) continue;
        const start = text === range.startContainer ? range.startOffset : 0;
        const end = text === range.endContainer ? range.endOffset : text.length;
        if (end > start) regions.push({text, start, end});
    }
    return regions;
}

export function getInlineColors(vditor: IVditor, range?: Range) {
    const editor = vditor[vditor.currentMode].element;
    if (!range || !editor.contains(range.commonAncestorContainer)) return {};
    if (range.collapsed) return colorsFor(range.startContainer);
    const colors = selectedRegions(editor, range).filter(({text, start, end}) =>
        text.data.slice(start, end).replace(/\u200b/g, "").trim()
    ).map(({text}) => colorsFor(text));
    const first = colors[0];
    if (!first) return {};
    return Object.fromEntries(properties.map(property => [
        property, colors.every(color => color[property] === first[property]) ? first[property] : "transparent",
    ]));
}

function editSelection(
    vditor: IVditor,
    range: Range,
    transform: (text: Text) => void,
    trim = false,
    includeInlineCode = false,
): boolean {
    const editor = vditor[vditor.currentMode].element;
    if (range.collapsed || !editor.contains(range.commonAncestorContainer)) return false;
    recordHistoryPosition(vditor);
    const regions = selectedRegions(editor, range, includeInlineCode);
    const selection = document.createRange();
    let first: Text | undefined;
    let last: Text | undefined;
    for (const {text, start, end} of regions) {
        const part = text.data.slice(start, end);
        const visible = trim ? part.replace(/^[\s\u200b]+|[\s\u200b]+$/g, "") : part;
        if (!visible) continue;
        const left = start + (trim ? part.indexOf(visible) : 0);
        const right = left + visible.length;
        if (right < text.length) text.splitText(right);
        const selected = left ? text.splitText(left) : text;
        transform(selected);
        first ??= selected;
        last = selected;
    }
    if (!first || !last) return false;
    selection.setStart(first, 0);
    selection.setEnd(last, last.length);
    editor.focus({preventScroll: true});
    document.getSelection()?.removeAllRanges();
    document.getSelection()?.addRange(selection);
    recordHistoryChange(vditor);
    return true;
}

export function applyInlineColor(vditor: IVditor, range: Range, property: ColorProperty, value: string): boolean {
    if (!isSupportedColor(property, value)) return false;
    return editSelection(vditor, range, selected => paintText(selected, property, value), true);
}

function isEditorMarker(node: Node): boolean {
    return node instanceof Element && node.matches(editorMarkers);
}

function splitInlineElement(element: HTMLElement, center: Node, keepCenter: boolean): Node {
    const siblings = Array.from(element.childNodes);
    const index = siblings.indexOf(center as ChildNode);
    const left = siblings.slice(0, index);
    const right = siblings.slice(index + 1);
    const wrap = (nodes: Node[]) => {
        const copy = element.cloneNode(false) as HTMLElement;
        copy.append(...left.filter(isEditorMarker).map(node => node.cloneNode(true)), ...nodes,
            ...right.filter(isEditorMarker).map(node => node.cloneNode(true)));
        return copy;
    };

    const remainder = (nodes: Node[]) => {
        const content = nodes.filter(node => !isEditorMarker(node));
        return content.some(node => node.nodeType === Node.ELEMENT_NODE || node.textContent?.replace(/\u200b/g, ""))
            ? [wrap(content)] : content;
    };

    const before = remainder(left);
    const after = remainder(right);
    const replacement = keepCenter ? wrap([center]) : center;
    element.replaceWith(...before, replacement, ...after);
    return replacement;
}

function releaseRed(text: Text, editor: HTMLElement) {
    let outer: HTMLElement | undefined;
    for (let element = text.parentElement; element && element !== editor; element = element.parentElement) {
        if (parseColorStyle(element.getAttribute(colorAttribute) || "")?.color === red) outer = element;
    }
    if (!outer) return;
    let center: Node = text;
    while (center.parentElement) {
        const parent = center.parentElement;
        const colors = parseColorStyle(parent.getAttribute(colorAttribute) || "");
        if (colors?.color === red) {
            delete colors.color;
            const style = styleText(colors);
            center = splitInlineElement(parent, center, !!style);
            if (style) setColorStyle(center as HTMLElement, style);
        } else {
            center = splitInlineElement(parent, center, true);
        }
        if (parent === outer) break;
    }
}

const boldSelector = "strong, b";

export function toggleHeadingBold(vditor: IVditor, range: Range): boolean {
    const editor = vditor.wysiwyg.element;
    if (range.collapsed) {
        const {startContainer, startOffset} = range;
        const anchor = startContainer instanceof Element ? startContainer : startContainer.parentElement;
        const bold = anchor?.closest(boldSelector);
        if (!bold || !editor.contains(bold)) return false;
        recordHistoryPosition(vditor);
        const parent = bold.parentNode;
        const index = Array.prototype.indexOf.call(parent.childNodes, bold);
        bold.replaceWith(...Array.from(bold.childNodes));
        if (startContainer === bold) document.getSelection()?.setPosition(parent, index + startOffset);
        else document.getSelection()?.setPosition(startContainer, startOffset);
        recordHistoryChange(vditor);
        return true;
    }
    const regions = selectedRegions(editor, range).filter(({text, start, end}) =>
        text.data.slice(start, end).replace(/\u200b/g, "").trim());
    if (!regions.length) return false;
    if (regions.every(({text}) => text.parentElement.closest(boldSelector))) {
        return removeInlineFormats(vditor, range, boldSelector);
    }
    return editSelection(vditor, range, text => {
        if (text.parentElement.closest(boldSelector)) return;
        // Rejoining a split run must not serialize as adjacent Markdown delimiters (****).
        // History bookmarks can leave empty text nodes between the pieces.
        while (text.previousSibling instanceof Text && !text.previousSibling.length) text.previousSibling.remove();
        while (text.nextSibling instanceof Text && !text.nextSibling.length) text.nextSibling.remove();
        const previous = text.previousSibling;
        const next = text.nextSibling;
        const strong = previous instanceof HTMLElement && previous.matches(boldSelector)
            ? previous : document.createElement("strong");
        if (!strong.parentNode) text.before(strong);
        strong.append(text);
        if (next instanceof HTMLElement && next.matches(boldSelector)) {
            strong.append(...Array.from(next.childNodes));
            next.remove();
        }
    }, true);
}

export function clearInlineFormatting(vditor: IVditor, range: Range): boolean {
    return removeInlineFormats(vditor, range, clearableInlineFormat, true);
}

function removeInlineFormats(vditor: IVditor, range: Range, selector: string, includeInlineCode = false): boolean {
    const editor = vditor[vditor.currentMode].element;
    const matchesClearable = (element: HTMLElement) => {
        if (!element.matches(selector)) return false;
        if (element.tagName === "CODE") {
            const blockParent = element.closest(blockLiteralContext);
            if (blockParent && blockParent !== editor && editor.contains(blockParent)) return false;
        }
        return true;
    };
    return editSelection(vditor, range, text => {
        let outer: HTMLElement | undefined;
        for (let element = text.parentElement; element && element !== editor; element = element.parentElement) {
            if (matchesClearable(element)) outer = element;
        }
        if (!outer) return;
        // Split only the inline ancestors of this text slice so the surrounding formatting survives.
        let center: Node = text;
        while (center.parentElement) {
            const parent = center.parentElement;
            center = splitInlineElement(parent, center, !matchesClearable(parent));
            if (parent === outer) break;
        }
    }, false, includeInlineCode);
}
