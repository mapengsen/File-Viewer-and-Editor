export function isDefaultBlack(value?: string) {
    if (!value) return false;
    const color = value.trim().toLowerCase();
    return /^(?:black|#000|#000f|#000000|#000000ff)$/.test(color) ||
        /^rgba?\s*\(\s*0(?:\s*,\s*0){2}(?:\s*,\s*1(?:\.0+)?)?\s*\)$/.test(color) ||
        /^rgba?\s*\(\s*0\s+0\s+0(?:\s*\/\s*(?:1(?:\.0+)?|100%))?\s*\)$/.test(color);
}

// Scan the original text, so escaped dollars cannot become delimiters after
// encoding a backslash. A matching code or math region consumes its contents.
export function mapMarkdownRegions(
    text: string,
    prose: (part: string) => string,
    literal: (part: string) => string = part => part,
) {
    const markers = /\\[\\$\x60~]|\${1,2}|\x60+|~{3,}/g;
    let from = 0;
    let result = "";
    for (let match = markers.exec(text); match; match = markers.exec(text)) {
        const marker = match[0];
        if (marker[0] === "\\") continue;
        let end = -1;
        if (marker[0] === "$") {
            const closing = marker.length === 1 ? /\\[^\r\n]|\$|[\r\n]/g : /\\[\s\S]|\$\$/g;
            closing.lastIndex = markers.lastIndex;
            for (let next = closing.exec(text); next; next = closing.exec(text)) {
                if (next[0][0] === "\\") continue;
                if (next[0] === marker && next.index > markers.lastIndex) end = closing.lastIndex;
                break;
            }
        } else {
            const lineStart = text.lastIndexOf("\n", match.index - 1) + 1;
            const fence = marker.length >= 3 && match.index - lineStart <= 3 &&
                /^ *$/.test(text.slice(lineStart, match.index)) && text.indexOf("\n", markers.lastIndex) !== -1;
            if (!fence && marker[0] === "~") continue;
            const closing = fence
                ? new RegExp("^ {0,3}" + marker[0] + "{" + marker.length + ",}[ \\t]*\\r?$", "gm")
                : /\x60+/g;
            closing.lastIndex = markers.lastIndex;
            for (let next = closing.exec(text); next; next = closing.exec(text)) {
                if (fence || next[0] === marker) {
                    end = closing.lastIndex;
                    break;
                }
            }
        }
        if (end < 0) continue;
        result += prose(text.slice(from, match.index)) + literal(text.slice(match.index, end));
        markers.lastIndex = from = end;
    }
    return result + prose(text.slice(from));
}

export function colorMarkdown(style: string, text: string): string {
    const escaped = mapMarkdownRegions(text, part =>
        part.replace(/[&<>\x5c\x60*_~[\]!|]/g, character => "&#" + character.charCodeAt(0) + ";"));
    return '<span style="' + style + '">' + escaped + "</span>";
}
