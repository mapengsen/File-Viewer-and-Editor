const literalContext = "pre, code, [data-type='code-block'], [data-type='html-block']";
const plainInlineSelector = "span, strong, b, em, i, u, s, del, strike, mark";

let blankSerial = 0;

function editorTemplate(html: string): HTMLTemplateElement {
    const template = document.createElement("template");
    template.innerHTML = html;
    return template;
}

function isPlainInlineWrapper(el: Element): boolean {
    return el.matches(plainInlineSelector)
        && !el.hasAttribute("data-type")
        && el.getAttribute("contenteditable") !== "false"
        && !el.classList.contains("vditor-ir__marker")
        && !el.classList.contains("vditor-ir__preview")
        && !el.classList.contains("vditor-editor-boundary");
}

function countEmptyParagraphLines(p: HTMLElement, forSpin: boolean): number {
    if (forSpin && p.querySelector("wbr")) {
        return 0;
    }
    for (const el of Array.from(p.querySelectorAll("*"))) {
        if (el.tagName === "BR" || (!forSpin && el.tagName === "WBR")) {
            continue;
        }
        if (isPlainInlineWrapper(el)) {
            continue;
        }
        return 0;
    }
    const clone = p.cloneNode(true) as HTMLElement;
    clone.querySelectorAll("wbr").forEach(wbr => wbr.remove());
    clone.querySelectorAll("br").forEach(br => br.replaceWith("\n"));
    let raw = (clone.textContent || "").replace(/\r/g, "");
    if (raw.endsWith("\n")) {
        raw = raw.slice(0, -1);
    }
    const clean = raw.replace(/\u200b/g, "");
    if (!/^[ \t\n]*$/.test(clean)) {
        return 0;
    }
    return clean.split("\n").length;
}

function pruneEmptyInlineAncestors(node: Node | null, stopAt: HTMLElement) {
    let current = node;
    while (current && current !== stopAt && current instanceof HTMLElement) {
        const parent = current.parentElement;
        if (isPlainInlineWrapper(current) && current.childNodes.length === 0) {
            current.remove();
            current = parent;
        } else {
            break;
        }
    }
}

function firstEditableLeaf(root: HTMLElement): Node | null {
    let current: Node | null = root.firstChild;
    while (current) {
        if (current instanceof HTMLElement && current.tagName === "WBR") {
            current = current.nextSibling;
            continue;
        }
        if (current instanceof HTMLElement && isPlainInlineWrapper(current) && current.firstChild) {
            current = current.firstChild;
            continue;
        }
        return current;
    }
    return null;
}

function extractLeadingBlankLines(container: HTMLElement): number {
    let count = 0;
    while (true) {
        const leaf = firstEditableLeaf(container);
        if (!leaf) break;
        if (leaf instanceof HTMLElement && leaf.tagName === "BR") {
            const parent = leaf.parentElement;
            leaf.remove();
            pruneEmptyInlineAncestors(parent, container);
            count++;
            continue;
        }
        if (leaf.nodeType === Node.TEXT_NODE) {
            const textNode = leaf as Text;
            let matched = false;
            while (/^[ \t\u200b]*\r?\n/.test(textNode.data)) {
                textNode.data = textNode.data.replace(/^[ \t\u200b]*\r?\n/, "");
                count++;
                matched = true;
            }
            if (textNode.data === "") {
                const parent = textNode.parentElement;
                textNode.remove();
                pruneEmptyInlineAncestors(parent, container);
                if (matched) continue;
            }
        }
        break;
    }
    return count;
}

type TrailingSegment =
    | { type: "br"; node: HTMLElement; text: string }
    | { type: "fullText"; node: Text; text: string }
    | { type: "partialText"; node: Text; cutIndex: number; text: string };

function collectTrailingBlankSegments(container: HTMLElement): TrailingSegment[] {
    const reversed: TrailingSegment[] = [];

    function walkBackward(parent: HTMLElement): boolean {
        for (let node = parent.lastChild; node; node = node.previousSibling) {
            if (node instanceof HTMLElement) {
                if (node.tagName === "WBR" || node.classList.contains("vditor-ir__preview")) {
                    continue;
                }
                if (node.tagName === "BR") {
                    reversed.push({ type: "br", node, text: "\n" });
                    continue;
                }
                if (isPlainInlineWrapper(node)) {
                    if (!walkBackward(node)) return false;
                    continue;
                }
                return false;
            }
            if (node.nodeType === Node.TEXT_NODE) {
                const textNode = node as Text;
                const match = textNode.data.match(/[\n\r\u200b \t]*$/);
                const tailLen = match ? match[0].length : 0;
                const cutIndex = textNode.data.length - tailLen;
                if (cutIndex > 0) {
                    if (tailLen > 0) {
                        reversed.push({
                            type: "partialText",
                            node: textNode,
                            cutIndex,
                            text: textNode.data.slice(cutIndex).replace(/\r/g, ""),
                        });
                    }
                    return false;
                }
                reversed.push({
                    type: "fullText",
                    node: textNode,
                    text: textNode.data.replace(/\r/g, ""),
                });
            }
        }
        return true;
    }

    walkBackward(container);
    return reversed.reverse();
}

function extractTrailingBlankLines(container: HTMLElement): number {
    if (container.tagName === "LI") {
        const lastEl = container.lastElementChild;
        if (lastEl && (lastEl.tagName === "UL" || lastEl.tagName === "OL")) {
            return 0;
        }
    }
    const segments = collectTrailingBlankSegments(container);
    if (!segments.length) return 0;

    const suffix = segments.map(seg => seg.text).join("");
    let trimmed = suffix;
    if (trimmed.endsWith("\n")) {
        trimmed = trimmed.slice(0, -1);
    }
    const cleanSuffix = trimmed.replace(/\u200b/g, "");
    const trailingCount = (cleanSuffix.match(/\n/g) || []).length;
    if (trailingCount === 0) return 0;

    let cutStarted = false;
    for (const seg of segments) {
        if (!cutStarted) {
            const newlineIdx = seg.text.indexOf("\n");
            if (newlineIdx === -1) {
                continue;
            }
            cutStarted = true;
            if (seg.type === "br") {
                const parent = seg.node.parentElement;
                seg.node.remove();
                pruneEmptyInlineAncestors(parent, container);
            } else if (seg.type === "partialText") {
                const rawTail = seg.node.data.slice(seg.cutIndex);
                const rawNewlineIdx = rawTail.indexOf("\n");
                seg.node.data = seg.node.data.slice(0, seg.cutIndex + (rawNewlineIdx >= 0 ? rawNewlineIdx : 0));
            } else {
                const rawNewlineIdx = seg.node.data.indexOf("\n");
                if (rawNewlineIdx > 0) {
                    seg.node.data = seg.node.data.slice(0, rawNewlineIdx);
                } else {
                    const parent = seg.node.parentElement;
                    seg.node.remove();
                    pruneEmptyInlineAncestors(parent, container);
                }
            }
        } else {
            const parent = seg.node.parentElement;
            seg.node.remove();
            pruneEmptyInlineAncestors(parent, container);
        }
    }
    return trailingCount;
}

function createTokenParagraph(token: string): HTMLParagraphElement {
    const p = document.createElement("p");
    p.setAttribute("data-block", "0");
    p.textContent = token;
    return p;
}

function prepareEditorHtmlForBlankLines(html: string, token: string, forSpin: boolean): { html: string; used: boolean } {
    if (forSpin ? !html.includes("<p") : (!html.includes("<p") && !html.includes("<li"))) {
        return { html, used: false };
    }
    const template = editorTemplate(html);
    let used = false;

    for (const child of Array.from(template.content.children)) {
        const el = child as HTMLElement;
        if (el.tagName === "P") {
            const emptyCount = countEmptyParagraphLines(el, forSpin);
            if (emptyCount > 0) {
                const replacements = Array.from({ length: emptyCount }, () => createTokenParagraph(token));
                el.replaceWith(...replacements);
                used = true;
                continue;
            }
            if (!forSpin && !el.closest(literalContext)) {
                const leading = extractLeadingBlankLines(el);
                for (let k = 0; k < leading; k++) {
                    el.before(createTokenParagraph(token));
                    used = true;
                }
                const trailing = extractTrailingBlankLines(el);
                let anchor: Element = el;
                for (let k = 0; k < trailing; k++) {
                    const next = createTokenParagraph(token);
                    anchor.after(next);
                    anchor = next;
                    used = true;
                }
                for (const node of Array.from(el.childNodes)) {
                    if (node.nodeType === Node.TEXT_NODE) {
                        const textNode = node as Text;
                        if (/\n[ \t\u200b]*\r?\n/.test(textNode.data)) {
                            textNode.data = textNode.data.replace(/\r?\n(?:[ \t\u200b]*\r?\n)+/g, match => {
                                const newlines = (match.match(/\n/g) || []).length;
                                if (newlines < 2) return match;
                                used = true;
                                return "\n\n" + Array(newlines - 1).fill(token).join("\n\n") + "\n\n";
                            });
                        }
                    }
                }
            }
        } else if (!forSpin && (el.tagName === "UL" || el.tagName === "OL")) {
            const lastLi = el.lastElementChild as HTMLElement | null;
            if (lastLi && lastLi.tagName === "LI") {
                const trailing = extractTrailingBlankLines(lastLi);
                let anchor: Element = el;
                for (let k = 0; k < trailing; k++) {
                    const next = createTokenParagraph(token);
                    anchor.after(next);
                    anchor = next;
                    used = true;
                }
            }
        }
    }

    return { html: used ? template.innerHTML : html, used };
}

interface BlankRunInfo {
    count: number;
    isLeading: boolean;
    isTrailing: boolean;
    rawLines: string[];
    out: string[];
}

function scanMarkdownLines(
    md: string,
    handlers: {
        onAllBlank: (raw: string) => string;
        onBlankRun: (info: BlankRunInfo) => void;
        finish: (out: string[], hasTrailingNewline: boolean) => string;
    },
): string {
    const lines = md.split("\n");
    let hasTrailingNewline = false;
    if (lines.length > 0 && lines[lines.length - 1] === "") {
        hasTrailingNewline = true;
        lines.pop();
    }
    if (lines.length === 0 || lines.every(l => /^[ \t]*$/.test(l))) {
        return handlers.onAllBlank(md);
    }

    const isLiteral = new Array<boolean>(lines.length).fill(false);
    let i = 0;

    if (/^---[ \t]*$/.test(lines[0])) {
        let end = -1;
        for (let j = 1; j < lines.length; j++) {
            if (/^(?:---|\.\.\.)[ \t]*$/.test(lines[j])) {
                end = j;
                break;
            }
        }
        if (end > 0) {
            for (let j = 0; j <= end; j++) isLiteral[j] = true;
            i = end + 1;
        }
    }

    const htmlRules: Array<[RegExp, RegExp | null]> = [
        [/^[ \t]*<(pre|script|style|textarea)(?:[ \t>]|$)/i, null],
        [/^[ \t]*<!--/, /-->/],
        [/^[ \t]*<\?/, /\?>/],
        [/^[ \t]*<![A-Z]/, />/],
        [/^[ \t]*<!\[CDATA\[/, /\]\]>/],
    ];

    while (i < lines.length) {
        const line = lines[i];

        const fenceMatch = line.match(/^[ \t>]*(`{3,}|~{3,})(.*)$/);
        if (fenceMatch && !(fenceMatch[1][0] === "`" && fenceMatch[2].includes("`"))) {
            const ch = fenceMatch[1][0];
            const len = fenceMatch[1].length;
            const closeRe = new RegExp(`^[ \\t>]*${ch}{${len},}[ \\t]*$`);
            isLiteral[i] = true;
            i++;
            while (i < lines.length) {
                isLiteral[i] = true;
                if (closeRe.test(lines[i])) {
                    i++;
                    break;
                }
                i++;
            }
            continue;
        }

        if (/^[ \t>]*\$\$/.test(line)) {
            const trimmed = line.replace(/^[ \t>]+/, "").trim();
            const singleLineMath = trimmed.length > 4 && trimmed.startsWith("$$") && trimmed.endsWith("$$");
            if (!singleLineMath) {
                isLiteral[i] = true;
                i++;
                while (i < lines.length) {
                    isLiteral[i] = true;
                    if (/\$\$[ \t]*$/.test(lines[i])) {
                        i++;
                        break;
                    }
                    i++;
                }
                continue;
            }
        }

        let matchedHtml = false;
        for (const [openRe, fixedCloseRe] of htmlRules) {
            const m = line.match(openRe);
            if (m) {
                const closeRe = fixedCloseRe || new RegExp(`</${m[1]}\\s*>`, "i");
                isLiteral[i] = true;
                if (!closeRe.test(line)) {
                    i++;
                    while (i < lines.length) {
                        isLiteral[i] = true;
                        if (closeRe.test(lines[i])) {
                            i++;
                            break;
                        }
                        i++;
                    }
                } else {
                    i++;
                }
                matchedHtml = true;
                break;
            }
        }
        if (matchedHtml) continue;

        i++;
    }

    const out: string[] = [];
    let idx = 0;
    while (idx < lines.length) {
        if (!isLiteral[idx] && /^[ \t]*$/.test(lines[idx])) {
            const start = idx;
            while (idx < lines.length && !isLiteral[idx] && /^[ \t]*$/.test(lines[idx])) {
                idx++;
            }
            const end = idx;
            const count = end - start;
            const isLeading = start === 0;
            const isTrailing = end === lines.length;
            const prevLine = start > 0 ? lines[start - 1] : "";
            const nextLine = end < lines.length ? lines[end] : "";
            const insideIndentedCode = !isLeading && !isTrailing
                && /^(?: {4}|\t)/.test(prevLine)
                && /^(?: {4}|\t)/.test(nextLine);
            if (insideIndentedCode) {
                for (let k = start; k < end; k++) out.push(lines[k]);
            } else {
                handlers.onBlankRun({ count, isLeading, isTrailing, rawLines: lines.slice(start, end), out });
            }
        } else {
            out.push(lines[idx]);
            idx++;
        }
    }

    return handlers.finish(out, hasTrailingNewline);
}

function injectBlankTokensIntoMarkdown(md: string, token: string): { markdown: string; used: boolean } {
    const normalized = md.replace(/\r\n?/g, "\n");
    if (normalized === "") {
        return { markdown: "", used: false };
    }
    let used = false;
    const markdown = scanMarkdownLines(normalized, {
        onAllBlank(raw) {
            if (!raw.includes("\n")) return "";
            used = true;
            const count = raw.split("\n").length;
            return Array(count).fill(token).join("\n\n") + "\n";
        },
        onBlankRun({ count, isLeading, isTrailing, rawLines, out }) {
            if (isLeading) {
                used = true;
                for (let k = 0; k < count; k++) {
                    out.push(token, "");
                }
            } else if (isTrailing) {
                used = true;
                for (let k = 0; k < count; k++) {
                    out.push("", token);
                }
            } else if (count >= 2) {
                used = true;
                const extra = count - 1;
                out.push("");
                for (let k = 0; k < extra; k++) {
                    out.push(token, "");
                }
            } else {
                out.push(...rawLines);
            }
        },
        finish(out, hasTrailingNewline) {
            return out.join("\n") + (hasTrailingNewline ? "\n" : "");
        },
    });
    return { markdown: used ? markdown : normalized, used };
}

function restoreBlankTokensInMarkdown(md: string, token: string, hadTokens: boolean): string {
    const normalized = md.replace(/\r\n?/g, "\n");
    const cleaned = scanMarkdownLines(normalized, {
        onAllBlank(raw) {
            return raw;
        },
        onBlankRun({ count, isLeading, isTrailing, out }) {
            if (!isLeading && !isTrailing && count >= 1) {
                out.push("");
            }
        },
        finish(out) {
            return out.length ? out.join("\n") + "\n" : "";
        },
    });

    if (!hadTokens || !cleaned.includes(token)) {
        return cleaned;
    }

    const lines = cleaned.split("\n");
    if (lines[lines.length - 1] === "") {
        lines.pop();
    }

    if (lines.every(l => l === "" || l === token)) {
        const tokenCount = lines.filter(l => l === token).length;
        return tokenCount <= 1 ? "" : "\n".repeat(tokenCount - 1);
    }

    const result: string[] = [];
    let i = 0;
    while (i < lines.length) {
        if (lines[i] === token || (lines[i] === "" && lines[i + 1] === token)) {
            const isLeading = result.length === 0;
            let tokenCount = 0;
            while (i < lines.length && (lines[i] === "" || lines[i] === token)) {
                if (lines[i] === token) tokenCount++;
                i++;
            }
            const isTrailing = i === lines.length;
            const blankLines = isLeading || isTrailing ? tokenCount : tokenCount + 1;
            for (let k = 0; k < blankLines; k++) {
                result.push("");
            }
        } else {
            result.push(lines[i]);
            i++;
        }
    }
    return result.join("\n") + "\n";
}

function restoreBlankTokensInDom(html: string, token: string, output: "editor" | "html"): string {
    if (!html.includes(token)) return html;
    const template = editorTemplate(html);
    for (const p of Array.from(template.content.querySelectorAll("p"))) {
        if (p.closest(literalContext)) continue;
        if ((p.textContent || "").trim() === token) {
            p.innerHTML = "<br>";
            if (output === "editor") {
                p.setAttribute("data-block", "0");
            } else {
                p.removeAttribute("data-block");
            }
        }
    }
    return template.innerHTML;
}

function withBlankLineTokens(
    value: string,
    input: "markdown" | "editor",
    output: "markdown" | "editor" | "html",
    forSpin: boolean,
    convert: (value: string) => string,
): string {
    if (!value && output !== "markdown") {
        return convert(value);
    }
    let token: string;
    do {
        token = "VditorBlankLineToken" + (++blankSerial) + "End";
    } while (value.includes(token));

    let prepared = value;
    let used = false;
    if (input === "markdown") {
        const injected = injectBlankTokensIntoMarkdown(value, token);
        prepared = injected.markdown;
        used = injected.used;
    } else {
        const domPrepared = prepareEditorHtmlForBlankLines(value, token, forSpin);
        prepared = domPrepared.html;
        used = domPrepared.used;
    }

    const converted = convert(prepared);
    if (output === "markdown") {
        return restoreBlankTokensInMarkdown(converted, token, used);
    }
    if (!used) {
        return converted;
    }
    return restoreBlankTokensInDom(converted, token, output);
}

export function bindBlankLineRendering(lute: Lute) {
    const wrap = (
        method: keyof Lute,
        input: "markdown" | "editor",
        output: "markdown" | "editor" | "html",
        forSpin = false,
    ) => {
        const original = (lute[method] as (value: string) => string).bind(lute);
        (lute[method] as (value: string) => string) = value =>
            withBlankLineTokens(value, input, output, forSpin, original);
    };
    for (const method of ["Md2VditorDOM", "Md2VditorIRDOM"] as const) wrap(method, "markdown", "editor");
    for (const method of ["SpinVditorDOM", "SpinVditorIRDOM"] as const) wrap(method, "editor", "editor", true);
    for (const method of ["VditorDOM2Md", "VditorIRDOM2Md"] as const) wrap(method, "editor", "markdown");
    for (const method of ["VditorDOM2HTML", "VditorIRDOM2HTML"] as const) wrap(method, "editor", "html");
}
