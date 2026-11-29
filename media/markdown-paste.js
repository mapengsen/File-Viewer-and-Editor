/* global markdownit, copiedFragment */
'use strict';

const clipboardMarkdownParser = typeof markdownit === 'function' ? markdownit({ html: false }) : undefined;
const markdownPasteTokens = new Set([
  'heading_open', 'blockquote_open', 'bullet_list_open', 'ordered_list_open', 'table_open',
  'fence', 'hr', 'strong_open', 'em_open', 's_open', 'code_inline', 'link_open', 'image'
]);

// Chat responses can leave a space before the closing bold marker of a whole line.
clipboardMarkdownParser?.core.ruler.before('inline', 'clipboard_bold_spacing', state => {
  for (const token of state.tokens) {
    if (token.type === 'inline') token.content = token.content.replace(/^(\*\*)(\S[^\n]*?)[ \t]+\*\*$/u, '$1$2$1');
  }
});

function renderClipboardMarkdown(page, clipboard, html) {
  const parser = clipboardMarkdownParser;
  const explicit = clipboard.getData('text/markdown');
  const text = explicit || clipboard.getData('text/plain');
  if (!parser || !text.trim()) return '';
  const env = {};
  const tokens = parser.parse(text, env);
  if (!explicit && !tokens.some(token =>
    markdownPasteTokens.has(token.type) || token.children?.some(child => markdownPasteTokens.has(child.type)))) return '';

  if (html) {
    const fragment = page.createElement('template');
    fragment.innerHTML = html;
    if (fragment.content.querySelector('[' + copiedFragment + ']')) return '';
    // Source editors can include syntax-highlighted spans alongside raw Markdown.
    // Paste already-rendered HTML through the existing rich text path.
    if (!explicit && fragment.content.querySelector('h1, h2, h3, h4, h5, h6, blockquote, ul, ol, table')) return '';
  }

  if (tokens.length === 3 && tokens[0].type === 'paragraph_open') {
    return parser.renderer.renderInline(tokens[1].children, parser.options, env);
  }
  return parser.renderer.render(tokens, parser.options, env);
}
