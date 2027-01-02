import { Constants } from "../constants";
import { hasEscapedVariable } from "../markdown/escapedVariables";
import { hasWebURL } from "../markdown/webLinks";
import { hasOnlyDefaultColorSpans, paintPastedText } from "../markdown/inlineColors";
import { PasteFormatMode } from "./globalLocalStorageSettings";
import { hasClosestBlock } from "./hasClosest";
import { getEditorRange, setSelectionFocus } from "./selection";

const colorSpanTag = /<span\s+style\s*=\s*(["'])[^"'<>]*\1\s*>([\s\S]*?)<\/span\s*>/gi;

// Let the Markdown parser handle paired math delimiters. Skip escaped dollars,
// prices, and literal HTML, but allow comparisons such as $x<y$.
const hasMarkdownMath = (text: string) => {
    if (!text.includes("$") || /<(?:\/?[a-z][\w:-]*(?:\s[^<>]*)?\/?>|[!?])/i.test(text)) return false;
    return /(?:^|[^\\$])\$(?![\s$])(?:\\[^\r\n]|[^\\$\r\n])+(?<!\s)\$(?![\d$])/.test(text) ||
        /^[ \t]*\$\$[^$]+\$\$[ \t]*$/m.test(text);
};

/** Detect whether clipboard HTML or Markdown plain text contains a table. */
export const hasTableInClipboard = (rawHtml: string, textPlain: string): boolean => {
    if (rawHtml && /<table\b/i.test(rawHtml)) {
        return true;
    }
    if (!textPlain || !textPlain.includes("|")) {
        return false;
    }
    const lines = textPlain.replace(/\r\n?/g, "\n").split("\n").map(line => line.trim()).filter(Boolean);
    for (let i = 1; i < lines.length; i++) {
        if (lines[i - 1].includes("|") && /^\|?(?:\s*:?-{3,}:?\s*\|)+\s*:?-{3,}:?\s*\|?$/.test(lines[i])) {
            return true;
        }
    }
    return false;
};

/**
 * Resolve effective paste mode for a clipboard payload:
 * - Cut ALWAYS preserves original formatting regardless of settings.
 * - Copy obeys the 3-option setting: withFormat | plainText | moderate (default: tables keep format, text is plain).
 */
export const resolveEffectivePasteFormat = (
    rawHtml: string,
    textPlain: string,
    isFromCut: boolean,
    mode: PasteFormatMode,
): "withFormat" | "plainText" | "markdown" => {
    if (isFromCut) {
        return "withFormat";
    }
    if (mode === "withFormat") {
        return "withFormat";
    }
    if (mode === "plainText") {
        return "plainText";
    }
    // Recognize our old black-only Markdown without interpreting arbitrary HTML.
    if (!rawHtml.trim() && (hasOnlyDefaultColorSpans(textPlain) ||
        (!textPlain.includes("<") && (hasWebURL(textPlain) || hasEscapedVariable(textPlain))))) {
        return "withFormat";
    }
    if (hasTableInClipboard(rawHtml, textPlain)) {
        return "withFormat";
    }
    if (hasMarkdownMath(textPlain)) {
        return "markdown";
    }
    if (rawHtml && /<img\b/i.test(rawHtml) && !textPlain.trim()) {
        return "withFormat";
    }
    return "plainText";
};

const htmlFragmentToPlainText = (html: string): string => {
    const doc = new DOMParser().parseFromString(html, "text/html");
    if (!doc.body) {
        return "";
    }
    doc.body.querySelectorAll("script, style, .vditor-ir__marker, .vditor-ir__preview, .vditor-copy").forEach(el => el.remove());
    doc.body.querySelectorAll("br").forEach(el => el.replaceWith("\n"));
    const blockSelector = "p, div, h1, h2, h3, h4, h5, h6, li, tr, pre, blockquote";
    doc.body.querySelectorAll("td, th").forEach((cell, _idx, list) => {
        const next = cell.nextElementSibling;
        if (next && (next.tagName === "TD" || next.tagName === "TH")) {
            cell.appendChild(doc.createTextNode("\t"));
        }
        void list;
    });
    const rows = Array.from(doc.body.querySelectorAll("tr"));
    rows.forEach((row, index) => {
        if (index < rows.length - 1) {
            row.appendChild(doc.createTextNode("\n"));
        }
    });
    doc.body.querySelectorAll(blockSelector).forEach((el) => {
        if (el.tagName === "TR" || el.hasAttribute("data-vscode-file-editor-copy") || el.hasAttribute("data-vditor-copy")) {
            return;
        }
        if (el.nextElementSibling || el.nextSibling?.textContent?.trim()) {
            el.appendChild(doc.createTextNode("\n"));
        }
    });
    return (doc.body.textContent || "")
        .replace(/\u200b/g, "")
        .replace(/\u00a0/g, " ")
        .replace(/\r\n?/g, "\n")
        .replace(/[ \t]+\n/g, "\n")
        .replace(/\n{3,}/g, "\n\n")
        .replace(/^\n+|\n+$/g, "");
};

/** Extract unformatted plain text for plainText / moderate-text paste. */
export const extractPlainTextForPaste = (
    rawHtml: string,
    textPlain: string,
    isVditorCopy: boolean,
): string => {
    if ((isVditorCopy || /<table\b/i.test(rawHtml)) && rawHtml.trim()) {
        const extracted = htmlFragmentToPlainText(rawHtml);
        if (extracted) {
            return extracted;
        }
    }
    if (textPlain) {
        const normalized = textPlain.replace(/\r\n?/g, "\n").replace(/\u200b/g, "");
        if (colorSpanTag.test(normalized)) {
            colorSpanTag.lastIndex = 0;
            const stripped = normalized.replace(colorSpanTag, (_m, _q, inner: string) => {
                const tpl = document.createElement("template");
                tpl.innerHTML = inner;
                return tpl.content.textContent || "";
            });
            return stripped;
        }
        return normalized;
    }
    if (rawHtml.trim()) {
        return htmlFragmentToPlainText(rawHtml);
    }
    return "";
};

const escapeHtml = (text: string): string => text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

/**
 * Insert literal plain text into WYSIWYG or IR without triggering Markdown/HTML formatting.
 * Respects red-pen editing mode if enabled.
 */
export const insertPlainText = (vditor: IVditor, rawText: string) => {
    const text = rawText.replace(/\r\n?/g, "\n");
    if (!text) {
        return;
    }
    const range = getEditorRange(vditor);
    if (range.toString() !== "") {
        vditor[vditor.currentMode].preventInput = true;
        document.execCommand("delete", false, "");
    }
    const lines = text.split("\n");
    if (lines.length === 1) {
        const painted = paintPastedText(vditor, escapeHtml(lines[0]));
        const tpl = document.createElement("template");
        tpl.innerHTML = painted;
        const fragment = tpl.content.cloneNode(true) as DocumentFragment;
        range.insertNode(fragment);
        range.collapse(false);
        setSelectionFocus(range);
        vditor[vditor.currentMode].range = range;
        return;
    }
    const [firstLine, ...restLines] = lines;
    if (firstLine) {
        const painted = paintPastedText(vditor, escapeHtml(firstLine));
        const tpl = document.createElement("template");
        tpl.innerHTML = painted;
        range.insertNode(tpl.content.cloneNode(true));
        range.collapse(false);
    }
    const blockElement = hasClosestBlock(range.startContainer);
    let anchor: Element | null = blockElement || vditor[vditor.currentMode].element.lastElementChild;
    let lastParagraph: HTMLElement | null = null;
    for (const line of restLines) {
        const p = document.createElement("p");
        p.setAttribute("data-block", "0");
        if (line) {
            p.innerHTML = paintPastedText(vditor, escapeHtml(line));
        } else {
            p.appendChild(document.createTextNode(Constants.ZWSP));
        }
        if (anchor && anchor.parentNode) {
            anchor.insertAdjacentElement("afterend", p);
        } else {
            vditor[vditor.currentMode].element.appendChild(p);
        }
        anchor = p;
        lastParagraph = p;
    }
    if (lastParagraph) {
        const nextRange = document.createRange();
        nextRange.selectNodeContents(lastParagraph);
        nextRange.collapse(false);
        setSelectionFocus(nextRange);
        vditor[vditor.currentMode].range = nextRange;
    }
};
