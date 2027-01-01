export const escapedVariable = "data-file-editor-escaped-variable";
const variableLetter = /^[A-Za-z\u0391-\u03A9\u03B1-\u03C9]$/;

// Leave products, escaped double stars and path patterns literal.
const standalone = (before: string, after: string) =>
    !/[\w*/\\:]$/.test(before) && !/^(?:[\w*/\\]|\.[a-z0-9])/i.test(after);

export function hasEscapedVariable(text: string) {
    for (const match of text.matchAll(/\\\*(.)\\\*/g)) {
        if (variableLetter.test(match[1]) && standalone(text.slice(0, match.index), text.slice(match.index + match[0].length))) {
            return true;
        }
    }
    return false;
}

// Lute has already separated Markdown escapes from code, URLs and TeX.
// Only pair two escaped stars around a standalone variable in the same text run.
export function renderEscapedVariables(root: ParentNode) {
    const escape = 'span[data-type="backslash"]';
    for (const open of root.querySelectorAll(escape)) {
        if (open.textContent !== "\\*" || open.closest("code, pre, kbd, samp, a, [data-type='html-inline']")) continue;
        // Preserve Vditor's temporary caret marker during an input pass.
        const start = open.nextSibling;
        const letter = start instanceof Element && start.tagName === "WBR" ? start.nextSibling : start;
        if (!(letter instanceof Text) || !variableLetter.test(letter.data)) continue;
        const end = letter.nextSibling;
        const close = end instanceof Element && end.tagName === "WBR" ? end.nextSibling : end;
        if (!(close instanceof Element) || !close.matches(escape) || close.textContent !== "\\*") continue;
        if (!standalone(open.previousSibling?.textContent || "", close.nextSibling?.textContent || "")) continue;
        const em = document.createElement("em");
        em.setAttribute(escapedVariable, "");
        open.replaceWith(em);
        if (start && start !== letter) em.append(start);
        em.append(letter);
        if (end && end !== close) em.append(end);
        close.remove();
    }
}

export function restoreEscapedVariables(root: DocumentFragment, html: boolean) {
    // Preserve the author's escapes on save and on the next editor render.
    const delimiter = html ? "*" : "\\*";
    for (const em of root.querySelectorAll("em[" + escapedVariable + "]")) {
        if (variableLetter.test(em.textContent || "") && !em.querySelector(":not(wbr)")) {
            em.replaceWith(delimiter, ...em.childNodes, delimiter);
        }
    }
    root.normalize();
}
