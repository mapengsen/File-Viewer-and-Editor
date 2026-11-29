'use strict';

const pastedTags = new Set(('a b blockquote br caption cite code dd del div dl dt em h1 h2 h3 h4 h5 h6 hr i img ins kbd ' +
  'li mark ol p pre q s samp small span strike strong sub sup table tbody td th thead tfoot tr u ul').split(' '));
const skipPasted = 'head, title, script, noscript, style, link, meta, base, iframe, object, embed, template, svg, math, input, select, textarea';
const pastedBlockText = 'blockquote, dd, div, dt, h1, h2, h3, h4, h5, h6, li, p, pre, table, td, th';
const pastedAttributes = {
  a: ['href', 'title'],
  img: ['src', 'alt', 'title', 'width', 'height'],
  ol: ['start', 'reversed', 'type'],
  li: ['value'],
  td: ['colspan', 'rowspan'],
  th: ['colspan', 'rowspan', 'scope']
};
const pastedEmphasis = ['font-weight', 'font-style', 'text-decoration-line', 'vertical-align'];
const copiedStyles = [...pastedEmphasis, 'font-family', 'font-size', 'color', 'background-color',
  'text-decoration-color', 'text-decoration-style', 'text-transform', 'white-space'];
const copiedFragment = 'data-vscode-file-editor-copy';
const tableGroup = 'thead, tbody, tfoot, tr';
const copyContainers = pastedBlockText + ', ol, ul, dl, ' + tableGroup;

function isClipboardSymbol(node) {
  return /^\p{So}[\uFE0E\uFE0F]?$/u.test(node.textContent.trim());
}

function styledClipboardSelection(page, range, originalValue) {
  const ancestor = range.commonAncestorContainer;
  let root = ancestor.nodeType === Node.TEXT_NODE ? ancestor.parentElement : ancestor;
  if (!root || !page.body.contains(root)) return '';
  // Include any enclosing inline markup, such as a link or underline.
  while (!root.matches(copyContainers) && root.parentElement &&
         page.defaultView.getComputedStyle(root.parentElement).display.startsWith('inline')) {
    root = root.parentElement;
  }
  if (root.matches(tableGroup)) root = root.closest('table') || root;

  const output = page.createElement('div');
  output.setAttribute(copiedFragment, '');
  const options = {
    range, properties: copiedStyles, originalValue, preserve: true,
    styleFor: element => page.defaultView.getComputedStyle(element)
  };
  if (root === page.body || (root.matches(pastedBlockText) && root.localName !== 'table')) {
    appendClipboardChildren(root, output, options);
  } else {
    appendClipboardNode(root, output, options, false);
  }
  return output.textContent.trim() ? output.outerHTML : '';
}

function matchingPaste(page, html, destination) {
  const source = page.createElement('template');
  source.innerHTML = html;
  const copied = source.content.querySelector('div[' + copiedFragment + ']');
  const output = page.createElement('div');
  appendClipboardChildren(copied || source.content, output, {
    properties: copied ? copiedStyles : pastedEmphasis,
    preserve: Boolean(copied), styleFor: element => element.style
  });
  if (!output.textContent.trim()) return '';
  if (copied) return output.innerHTML;

  // Give top-level inline text the same baseline as pasted block text.
  for (const node of [...output.childNodes]) {
    if (node.nodeType !== Node.TEXT_NODE || !node.data.trim()) continue;
    const span = page.createElement('span');
    node.replaceWith(span);
    span.append(node);
  }
  const styled = new Set([...output.children, ...output.querySelectorAll(pastedBlockText)]);
  for (const element of styled) {
    if (!element.textContent.trim()) continue;
    for (const property of ['font-family', 'font-size', 'color']) {
      if (property === 'color' && isClipboardSymbol(element) && element.style.color) continue;
      element.style.setProperty(property, destination.getPropertyValue(property), 'important');
    }
  }
  return output.innerHTML;
}

function appendClipboardChildren(from, into, options, copiedParent = false) {
  for (const node of from.childNodes) appendClipboardNode(node, into, options, copiedParent);
}

function appendClipboardNode(node, into, options, copiedParent) {
  const { range, originalValue } = options;
  if (range && !range.intersectsNode(node)) return;
  const page = into.ownerDocument;
  if (node.nodeType === Node.TEXT_NODE) {
    const start = range?.startContainer === node ? range.startOffset : 0;
    const end = range?.endContainer === node ? range.endOffset : node.length;
    const text = node.data.slice(start, end);
    if (!text) return;
    if (range && !copiedParent && text.trim()) {
      const span = page.createElement('span');
      span.textContent = text;
      setClipboardStyle(node.parentElement, span, options);
      into.append(span);
    } else {
      into.append(page.createTextNode(text));
    }
    return;
  }
  if (node.nodeType !== Node.ELEMENT_NODE || node.matches(skipPasted)) return;
  const tag = node.localName === 'font' && isClipboardSymbol(node) ? 'span' : node.localName;
  if (!pastedTags.has(tag)) {
    appendClipboardChildren(node, into, options);
    return;
  }
  const element = page.createElement(tag);
  for (const name of pastedAttributes[tag] || []) {
    const attribute = node.getAttributeNode(name);
    if (!attribute) continue;
    const value = originalValue ? originalValue(node, attribute) : attribute.value;
    if ((name === 'href' || name === 'src') && !canPasteUrl(value, name)) continue;
    element.setAttribute(name, value);
  }
  if (tag === 'img' && !element.hasAttribute('src')) return;
  appendClipboardChildren(node, element, options, true);
  setClipboardStyle(node, element, options);
  if (range && element.childElementCount && element.style.backgroundColor &&
      options.styleFor(node).display.startsWith('inline')) moveHighlightToText(element);
  if (tag === 'span' && !element.hasAttributes()) into.append(...element.childNodes);
  else into.append(element);
}

function setClipboardStyle(source, target, { properties, styleFor, preserve, range }) {
  const style = styleFor(source);
  for (const property of properties) {
    const value = range && property === 'background-color'
      ? clipboardHighlight(source, style)
      : style.getPropertyValue(property);
    if (value) target.style.setProperty(property, value, preserve ? 'important' : '');
  }
  // Keep the visible color of a standalone glyph even when the clipboard
  // only provides standard rich text and destination matching is enabled.
  if (isClipboardSymbol(target)) {
    const fill = style.getPropertyValue('-webkit-text-fill-color');
    const color = fill && fill !== 'transparent' && fill !== 'rgba(0, 0, 0, 0)'
      ? fill
      : style.getPropertyValue('color') || (source.localName === 'font' && source.getAttribute('color'));
    if (color) target.style.setProperty('color', color, 'important');
  }
}

function clipboardHighlight(source, style) {
  // Chromium can remove enclosing inline spans when pasting. Carry the visible
  // highlight to their descendants so it survives that cleanup.
  let color = style.backgroundColor;
  for (let parent = source.parentElement; color === 'rgba(0, 0, 0, 0)' && parent; parent = parent.parentElement) {
    const parentStyle = source.ownerDocument.defaultView.getComputedStyle(parent);
    if (!parentStyle.display.startsWith('inline')) break;
    color = parentStyle.backgroundColor;
  }
  return color === 'rgba(0, 0, 0, 0)' ? '' : color;
}

function moveHighlightToText(element) {
  // Nested elements already carry their effective highlight. A duplicate on
  // their parent makes Chromium treat both as redundant when inserting HTML.
  const color = element.style.backgroundColor;
  element.style.removeProperty('background-color');
  for (const node of [...element.childNodes]) {
    if (node.nodeType !== Node.TEXT_NODE || !node.data.trim()) continue;
    const span = element.ownerDocument.createElement('span');
    span.style.setProperty('background-color', color, 'important');
    node.replaceWith(span);
    span.append(node);
  }
}

function canPasteUrl(value, attribute) {
  try {
    const protocol = new URL(value, 'https://example.invalid/').protocol;
    if (protocol === 'http:' || protocol === 'https:') return true;
    if (attribute === 'href') return protocol === 'mailto:' || protocol === 'tel:';
    return /^data:image\/(?:png|jpe?g|gif|webp|avif|bmp);base64,/i.test(value);
  } catch {
    return false;
  }
}
