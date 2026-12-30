/* global acquireVsCodeApi, sourceTree, createResources, createHeadingOutline, createBlockControls */
import { hasShortcutOverride, headingLevelForShortcut, matchesShortcut } from '../integrations/office-viewer/resource/shortcuts.mjs';
/* global matchingPaste, styledClipboardSelection */
/* global renderClipboardMarkdown */
/* global createHtmlFind */
/* global createTableControls, createHtmlTable, styleInsertedTable, readTableGrid, editHtmlTable */
'use strict';

const vscode = acquireVsCodeApi();
const byId = id => document.getElementById(id);
const canvas = byId('canvas');
const toolbar = byId('tools');
const status = byId('status');
const dialog = byId('dialog');
const zoomSlider = byId('zoom-slider');
const zoomInput = byId('zoom-actual');
const defaultZoom = Number(zoomSlider.defaultValue);
const minZoom = Number(zoomSlider.min);
const maxZoom = Number(zoomSlider.max);
const outline = createHeadingOutline(byId('outline'), byId('outline-toggle'), byId('outline-divider'),
  byId('outline-depth'), depth => vscode.postMessage({ type: 'outlineDepth', depth }), focusOutlineHeading);
const deleteTableButton = byId('table-delete');
const paragraphControls = createBlockControls(byId('paragraph-actions'), canvas, insertionBlockAt, {
  canShow: block => canEditCanvas() && block.isContentEditable,
  onShow: block => { deleteTableButton.hidden = block.localName !== 'table'; }
});
const deleteCodeButton = byId('code-delete');
const codeControls = createBlockControls(byId('code-actions'), canvas, codeBlockAt, {
  inside: true,
  canShow: () => true,
  onShow: block => { deleteCodeButton.disabled = !canEditCanvas() || !block.isContentEditable; }
});
const tableControls = createTableControls(canvas, byId('table-actions'), byId('table-menu'), canEditCanvas, applyTableEdit);
const findBar = createHtmlFind(byId('find-bar'), canEditCanvas, matchesShortcut);
const blockSelector = 'p, h1, h2, h3, h4, h5, h6, blockquote, pre';
const codeBlockSelector = 'figure[data-file-editor-code-block]';
const paragraphSizes = { p: 1, h1: 2, h2: 1.55, h3: 1.35, h4: 1.2, h5: 1.1, h6: 1.05 };
const normalizedHeadingColor = '#956fe7';

let page;
let baseElement;
let documentUrl;
let documentStyles = [];
let resources;
let version = -1;
let delay = 300;
let readBody;
let acknowledgedBody;
let timer;
let inFlight;
let conflict = false;
let queuedPrint = false;
let queuedSource = false;
let queuedSave = false;
let selection;
let zoom = defaultZoom;
let zoomStyle;
let pendingScrollRestore;
let scrollRestoreObserver;

function escapeHtml(value) {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function replaceAttributes(element, attributes) {
  for (const name of element.getAttributeNames()) element.removeAttribute(name);
  for (const attr of attributes) {
    if (!/^[a-z_][a-z0-9_.:-]*$/i.test(attr.name) || attr.name.startsWith('on') || attr.name === 'contenteditable') continue;
    element.setAttribute(attr.prefix ? attr.prefix + ':' + attr.name : attr.name, attr.value);
  }
}

function displayDocument(message) {
  const view = page.defaultView;
  const { scrollX, scrollY } = view;
  const firstRender = version === -1;
  if (firstRender) requestAnimationFrame(() => document.getElementById('fve-first-frame')?.remove());
  version = message.version;
  delay = message.delay;
  closeColorPicker();
  selection = undefined;
  resources?.dispose();
  resources = createResources(message.baseUrl);
  acknowledgedBody = message.html.bodySource;
  updateParagraphMenu('');
  byId('filename').textContent = message.filename;
  byId('breadcrumb').textContent = 'body';

  documentUrl = message.documentUrl && new URL(message.documentUrl).href;
  let base = message.baseUrl;
  try {
    if (message.html.baseHref) {
      const candidate = new URL(message.html.baseHref, base);
      if (['http:', 'https:', 'vscode-webview:'].includes(candidate.protocol)) base = candidate.href;
    }
  } catch {
    // An invalid author base leaves the document directory in use.
  }
  if (base) baseElement.href = base;
  else baseElement.removeAttribute('href');
  replaceAttributes(page.documentElement, message.html.htmlAttrs);
  replaceAttributes(page.body, message.html.bodyAttrs);
  page.body.contentEditable = 'true';
  page.body.spellcheck = false;
  page.body.innerHTML = message.html.bodyHtml;
  for (const node of documentStyles) node.remove();
  const styles = page.createElement('template');
  styles.innerHTML = message.html.styles;
  documentStyles = [...styles.content.childNodes];
  zoomStyle.before(styles.content);

  readBody = sourceTree(page.body, message.html, resources.originalValue);
  resources.attach(page, base);
  outline.attach(page.body);
  if (firstRender && message.scrollPosition) pendingScrollRestore = message.scrollPosition;
  if (pendingScrollRestore) {
    restoreScrollPosition();
    if (pendingScrollRestore && !scrollRestoreObserver) {
      scrollRestoreObserver = new ResizeObserver(restoreScrollPosition);
      scrollRestoreObserver.observe(page.body);
    }
  } else {
    view.scrollTo({ left: scrollX, top: scrollY, behavior: 'instant' });
  }
  paragraphControls.setCaret(undefined);
  codeControls.clearHover();
  codeControls.setCaret(undefined);
  tableControls.reset();
  toolbar.inert = false;
  status.textContent = 'Synced';
  if (queuedSave) flush();
}

function rememberScrollPosition() {
  if (!readBody || pendingScrollRestore) return;
  const { scrollX, scrollY } = page.defaultView;
  vscode.postMessage({ type: 'scrollPosition', x: scrollX * 100 / zoom, y: scrollY * 100 / zoom });
}

function stopScrollRestore() {
  pendingScrollRestore = undefined;
  scrollRestoreObserver?.disconnect();
  scrollRestoreObserver = undefined;
}

function restoreScrollPosition() {
  if (!pendingScrollRestore) return;
  const { x, y } = pendingScrollRestore;
  const left = x * zoom / 100;
  const top = y * zoom / 100;
  const view = page.defaultView;
  view.scrollTo({ left, top, behavior: 'instant' });
  // The body can be too short until its images or styles have loaded.
  if (Math.abs(view.scrollX - left) < 1 && Math.abs(view.scrollY - top) < 1) stopScrollRestore();
}

function initializeCanvas() {
  const frame = document.createElement('iframe');
  frame.title = 'Editable HTML document';
  frame.setAttribute('sandbox', 'allow-same-origin');
  const origin = document.body.dataset.resourceOrigin;
  const policy = "default-src 'none'; style-src 'unsafe-inline' " + origin + " https: http: blob:; img-src " + origin +
    " data: blob: https: http:; font-src " + origin + " data: blob: https: http:; media-src " + origin + " https: http: data: blob:";
  frame.srcdoc = '<!doctype html><html><head><meta charset="utf-8">' +
    '<meta http-equiv="Content-Security-Policy" content="' + escapeHtml(policy) + '">' +
    '<base><style>body:empty{min-height:calc(100vh - 16px)}</style></head><body></body></html>';
  toolbar.inert = true;
  frame.addEventListener('load', () => {
    page = frame.contentDocument;
    if (page?.URL !== 'about:srcdoc' || !page.body) {
      status.textContent = 'Design view could not load';
      return;
    }
    baseElement = page.head.querySelector('base');
    zoomStyle = page.createElement('style');
    page.head.append(zoomStyle);
    setZoom(zoom);
    paragraphControls.attach(frame);
    codeControls.attach(frame);
    tableControls.attach(frame);
    findBar.attach(page);
    page.addEventListener('input', event => {
      if (!event.isComposing) schedule();
    });
    page.addEventListener('compositionend', schedule);
    page.addEventListener('selectionchange', () => rememberSelection());
    page.addEventListener('copy', copyStyledText);
    page.addEventListener('cut', cutStyledText);
    page.addEventListener('paste', pasteStyledText);
    page.addEventListener('pointerdown', dismissColorPicker);
    page.addEventListener('click', followDocumentLink);
    page.addEventListener('click', event => {
      if (event.button === 0 && event.target.isContentEditable) rememberSelection(true);
    });
    page.addEventListener('wheel', zoomWithWheel, { passive: false });
    page.addEventListener('submit', event => event.preventDefault());
    page.addEventListener('keydown', useHeadingShortcut, true);
    page.addEventListener('keydown', requestEditorShortcut);
    page.defaultView.addEventListener('scroll', rememberScrollPosition, { passive: true });
    for (const type of ['pointerdown', 'wheel', 'keydown']) {
      page.addEventListener(type, stopScrollRestore, { capture: true, passive: true });
      document.addEventListener(type, stopScrollRestore, { capture: true, passive: true });
    }
    const initialSnapshotEl = byId('html-initial-snapshot');
    if (initialSnapshotEl) {
      const raw = initialSnapshotEl.textContent;
      initialSnapshotEl.remove();
      try {
        displayDocument(JSON.parse(raw));
        vscode.postMessage({ type: 'fileEditorShortcutsReady' });
        return;
      } catch {
        // Fall back to requesting a fresh snapshot from the extension host.
      }
    }
    vscode.postMessage({ type: 'ready' });
  }, { once: true });
  canvas.append(frame);
}

function setZoom(value) {
  zoom = Math.max(minZoom, Math.min(maxZoom, value));
  const label = zoom + '%';
  if (zoomStyle) zoomStyle.textContent = zoom === 100 ? '' : ':root { zoom: ' + label + ' !important; }';
  zoomSlider.value = String(zoom);
  zoomSlider.setAttribute('aria-valuetext', label);
  zoomInput.value = label;
  byId('zoom-out').disabled = zoom === minZoom;
  byId('zoom-in').disabled = zoom === maxZoom;
  paragraphControls.refresh();
  codeControls.refresh();
  tableControls.refresh();
}

function zoomWithWheel(event) {
  const delta = event.deltaY || event.deltaX;
  if (!event.shiftKey || event.altKey || event.ctrlKey || event.metaKey || !delta) return;
  event.preventDefault();
  setZoom(zoom + (delta < 0 ? 10 : -10));
}

byId('zoom-out').addEventListener('click', () => setZoom(zoom - 10));
byId('zoom-in').addEventListener('click', () => setZoom(zoom + 10));
byId('zoom-reset').addEventListener('click', () => setZoom(defaultZoom));
zoomSlider.addEventListener('input', () => setZoom(zoomSlider.valueAsNumber));

function commitZoom() {
  const entry = /^(\d+)\s*%?$/.exec(zoomInput.value.trim());
  if (entry) setZoom(Number(entry[1]));
  else zoomInput.value = zoom + '%';
}

zoomInput.addEventListener('focus', () => zoomInput.select());
zoomInput.addEventListener('change', commitZoom);
zoomInput.addEventListener('keydown', event => {
  if (event.key !== 'Enter' && event.key !== 'Escape') return;
  event.preventDefault();
  if (event.key === 'Enter') commitZoom();
  else zoomInput.value = zoom + '%';
  zoomInput.select();
});

function followDocumentLink(event) {
  const link = event.target.closest?.('a[href], area[href]');
  if (!link) return;
  event.preventDefault();
  if (event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;

  const href = link.getAttribute('href').trim();
  let fragment = href.slice(href.indexOf('#') + 1);
  if (!href.startsWith('#')) {
    if (!documentUrl || !href.includes('#')) return;
    try {
      const url = new URL(href, link.baseURI);
      fragment = url.hash.slice(1);
      url.hash = '';
      if (url.href !== documentUrl) return;
    } catch {
      return;
    }
  }

  let name = fragment;
  try {
    name = decodeURIComponent(fragment);
  } catch {
    // A literal percent sign can still be part of an anchor ID.
  }
  const owner = link.ownerDocument;
  const target = owner.getElementById(name) ||
    [...owner.getElementsByName(name)].find(element => element.localName === 'a');
  if (target) target.scrollIntoView({ block: 'start', inline: 'nearest' });
  else if (!name || name.toLowerCase() === 'top') owner.defaultView.scrollTo(0, 0);
}

let lastCutPlainText = null;

function copyStyledText(event) {
  if (!readBody || !event.clipboardData || event.target.closest?.('input, textarea')) return;
  const selection = page.getSelection();
  if (!selection.rangeCount || selection.isCollapsed) return;
  const html = styledClipboardSelection(page, selection.getRangeAt(0), resources.originalValue);
  if (!html) return;
  lastCutPlainText = null;
  event.clipboardData.setData('text/plain', selection.toString());
  event.clipboardData.setData('text/html', html);
  event.preventDefault();
}

function cutStyledText(event) {
  if (!readBody || conflict || !canEditCanvas() || !event.clipboardData || event.target.closest?.('input, textarea, select')) return;
  const selection = page.getSelection();
  if (!selection.rangeCount || selection.isCollapsed) return;
  const range = selection.getRangeAt(0);
  const startNode = range.startContainer;
  const startElement = startNode.nodeType === Node.ELEMENT_NODE ? startNode : startNode.parentElement;
  if (!startElement?.isContentEditable || !page.body.contains(startNode)) return;
  const plain = selection.toString();
  if (startElement.closest(codeBlockSelector)) {
    lastCutPlainText = plain || null;
    event.clipboardData.setData('text/plain', plain);
    event.preventDefault();
    if (page.execCommand('delete', false)) {
      rememberSelection();
      schedule();
    }
    return;
  }
  const html = styledClipboardSelection(page, range, resources.originalValue);
  if (!html) return;
  lastCutPlainText = plain || null;
  const cutHtml = html.replace('data-vscode-file-editor-copy=""', 'data-vscode-file-editor-copy="" data-file-editor-cut="1"');
  event.clipboardData.setData('text/plain', plain);
  event.clipboardData.setData('text/html', cutHtml);
  event.preventDefault();
  if (page.execCommand('delete', false)) {
    rememberSelection();
    schedule();
  }
}

function hasClipboardTableOrImage(html, plain) {
  if (html && /<(?:table|img)\b/i.test(html)) return true;
  if (!plain || !plain.includes('|')) return false;
  const lines = plain.replace(/\r\n?/g, '\n').split('\n').map(line => line.trim()).filter(Boolean);
  for (let i = 1; i < lines.length; i++) {
    if (lines[i - 1].includes('|') && /^\|?(?:\s*:?-{3,}:?\s*\|)+\s*:?-{3,}:?\s*\|?$/.test(lines[i])) return true;
  }
  return false;
}

function pasteStyledText(event) {
  if (!readBody || conflict || !event.target.isContentEditable || event.target.closest('input, textarea, select')) return;
  const clipboard = event.clipboardData;
  const current = page.getSelection();
  if (!clipboard || !current.rangeCount) return;
  const node = current.getRangeAt(0).startContainer;
  if (!page.body.contains(node)) return;
  let destination = node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement;
  const plainText = clipboard.getData('text/plain');
  if (destination.closest(codeBlockSelector)) {
    event.preventDefault();
    if (plainText && page.execCommand('insertText', false, plainText)) {
      rememberSelection();
      schedule();
    }
    return;
  }
  const html = clipboard.getData('text/html');
  const isFromCut = html.includes('data-file-editor-cut') || (lastCutPlainText !== null && plainText === lastCutPlainText);
  const pasteMode = window.fileEditorGetPasteFormat?.() || 'moderate';
  const keepFormat = isFromCut
    || pasteMode === 'withFormat'
    || (pasteMode === 'moderate' && hasClipboardTableOrImage(html, plainText));
  if (!keepFormat) {
    if (!plainText) return;
    event.preventDefault();
    if (page.execCommand('insertText', false, plainText)) {
      rememberSelection();
      schedule();
    }
    return;
  }
  const markdown = !destination.closest('pre, code') && renderClipboardMarkdown(page, clipboard, html);
  let content = markdown;
  if (!content && html) {
    const block = paragraphAt(node);
    if (block && !block.textContent.trim()) {
      destination = [block.previousElementSibling, block.nextElementSibling]
        .find(sibling => sibling?.matches('p, div') && sibling.textContent.trim()) || block;
    }
    content = matchingPaste(page, html, page.defaultView.getComputedStyle(destination));
  }
  if (!content) return;
  event.preventDefault();
  const formattedBlocks = 'h1, h2, h3, h4, h5, h6, table';
  const existing = markdown && new Set(page.body.querySelectorAll(formattedBlocks));
  if (page.execCommand('insertHTML', false, content)) {
    if (existing) {
      for (const block of page.body.querySelectorAll(formattedBlocks)) {
        if (existing.has(block)) continue;
        if (block.localName === 'table') styleInsertedTable(block);
        else applyParagraphTypography(block);
      }
    }
    rememberSelection();
    schedule();
  }
}

function focusOutlineHeading(heading) {
  stopScrollRestore();
  if (!canEditCanvas() || !heading.isContentEditable) return;
  page.body.focus({ preventScroll: true });
  page.getSelection().collapse(heading, 0);
  rememberSelection(true);
}

function rememberSelection(revealOutline = false) {
  if (!page) return;
  const current = page.getSelection();
  let node = current.anchorNode;
  paragraphControls.setCaret(current.isCollapsed ? insertionBlockAt(node) : undefined);
  codeControls.setCaret(codeBlockAt(node));
  const anchor = node?.nodeType === Node.ELEMENT_NODE ? node : node?.parentElement;
  tableControls.setCell(anchor?.closest('td, th'));
  if (!node || !page.body.contains(node)) return;
  if (current.rangeCount) selection = current.getRangeAt(0).cloneRange();
  if (current.isCollapsed && anchor?.isContentEditable) outline.setLocation(selection, revealOutline);
  const startStyle = paragraphAt(node)?.localName || 'p';
  const endStyle = paragraphAt(current.focusNode)?.localName || 'p';
  updateParagraphMenu(startStyle === endStyle ? startStyle : '');
  const chain = [];
  if (node.nodeType !== Node.ELEMENT_NODE) node = node.parentElement;
  while (node && node !== page.body) {
    chain.unshift(node.localName + (node.id ? '#' + node.id : ''));
    node = node.parentElement;
  }
  byId('breadcrumb').textContent = ['body', ...chain].join(' › ');
}

function paragraphAt(node) {
  return (node?.nodeType === 1 ? node : node?.parentElement)?.closest(blockSelector);
}

function insertionBlockAt(node) {
  const element = node?.nodeType === Node.ELEMENT_NODE ? node : node?.parentElement;
  return element?.closest('table') || paragraphAt(node);
}

function codeBlockAt(node) {
  const element = node?.nodeType === Node.ELEMENT_NODE ? node : node?.parentElement;
  return element?.closest(codeBlockSelector) || element?.closest('pre');
}

function codeBlockText(block) {
  const pre = block?.matches('pre') ? block : block?.querySelector('pre');
  return pre?.textContent ? pre.innerText : '';
}

byId('code-copy').addEventListener('click', () => {
  const text = codeBlockText(codeControls.target);
  if (text) vscode.postMessage({ type: 'copyCode', text });
});

deleteCodeButton.addEventListener('click', () => {
  const block = codeControls.target;
  if (!canEditCanvas() || !block?.isContentEditable) return;
  const parent = block.parentNode;
  const offset = [...parent.childNodes].indexOf(block);
  page.body.focus({ preventScroll: true });
  block.remove();
  page.getSelection().collapse(parent, offset);
  codeControls.clearHover();
  rememberSelection();
  schedule();
});

byId('paragraph-add').addEventListener('click', () => {
  const block = paragraphControls.target;
  if (!canEditCanvas() || !block?.isContentEditable) return;
  paragraphControls.clearHover();
  const paragraph = page.createElement('p');
  paragraph.append(page.createElement('br'));
  (block.closest(codeBlockSelector) || block).after(paragraph);
  page.body.focus({ preventScroll: true });
  page.getSelection().collapse(paragraph, 0);
  paragraph.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  rememberSelection();
  schedule();
});

deleteTableButton.addEventListener('click', () => {
  const table = paragraphControls.target;
  if (!canEditCanvas() || table?.localName !== 'table' || !table.isContentEditable) return;
  page.body.focus({ preventScroll: true });
  const range = page.createRange();
  range.selectNode(table);
  const current = page.getSelection();
  current.removeAllRanges();
  current.addRange(range);
  if (!page.execCommand('delete')) return;
  paragraphControls.clearHover();
  tableControls.reset();
  rememberSelection();
  schedule();
});

function canEditCanvas() {
  return Boolean(readBody && !conflict && !canvas.inert);
}

function focusTableCell(cell) {
  if (!cell) return;
  page.body.focus({ preventScroll: true });
  page.getSelection().collapse(cell, 0);
  cell.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  rememberSelection();
}

function applyTableEdit(cell, action, alignment) {
  if (!canEditCanvas() || !page.body.contains(cell) || !cell.isContentEditable) return;
  const table = cell.closest('table');
  if (!table) return;
  const next = editHtmlTable(readTableGrid(table), cell, action, alignment);
  focusTableCell(next);
  tableControls.refresh();
  schedule();
}

function updateParagraphMenu(value) {
  paragraphMenu.value = value;
  const label = paragraphMenu.selectedOptions[0].textContent;
  paragraphMenu.previousElementSibling.textContent = /^h[1-6]$/.test(value) ? label : 'H';
  paragraphMenu.title = paragraphMenu.parentElement.title = value ? 'Paragraph (' + label + ')' : 'Paragraph';
}

function focusSelection() {
  if (!page?.body || !readBody) return false;
  page.body.focus();
  if (selection && page.body.contains(selection.startContainer) && page.body.contains(selection.endContainer)) {
    const current = page.getSelection();
    current.removeAllRanges();
    current.addRange(selection);
  }
  return true;
}

function command(name, value = null) {
  if (!focusSelection()) return;
  page.execCommand('styleWithCSS', false, name !== 'fontSize');
  page.execCommand(name, false, value);
  rememberSelection();
  schedule();
}

function setBlockFontSize(block, size) {
  block.style.setProperty('font-size', size, 'important');
  for (const span of block.querySelectorAll('span[style], font[size]')) {
    if (span.hasAttribute('size') || span.style.fontSize) {
      span.style.setProperty('font-size', 'inherit', 'important');
    }
  }
}

function applyParagraphTypography(block) {
  const tag = block.localName;
  const size = paragraphSizes[tag];
  if (!size) return;
  setBlockFontSize(block, size + 'em');
  block.style.setProperty('font-weight', tag === 'p' ? 'normal' : 'bold', 'important');
}

function setCustomFontSize(value) {
  const size = Number(value);
  if (!Number.isFinite(size) || size <= 0 || conflict || !focusSelection()) return;
  const current = page.getSelection();
  if (!current.rangeCount) return;
  const range = current.getRangeAt(0);
  const pixels = size + 'px';
  if (range.collapsed) {
    const element = current.anchorNode.nodeType === Node.ELEMENT_NODE ? current.anchorNode : current.anchorNode.parentElement;
    let block = paragraphAt(element) || element.closest('div, li, td, th');
    if (!block) {
      page.execCommand('formatBlock', false, 'p');
      block = paragraphAt(current.anchorNode);
    }
    if (block) setBlockFontSize(block, pixels);
  } else {
    resizeSelectedText(current, range, pixels);
  }
  rememberSelection();
  schedule();
}

function resizeSelectedText(current, range, size) {
  const root = range.commonAncestorContainer;
  const walker = page.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const parts = [];
  for (let node = root.nodeType === Node.TEXT_NODE ? root : walker.nextNode(); node; node = walker.nextNode()) {
    const parent = node.parentElement;
    if (!range.intersectsNode(node) || !(parent instanceof page.defaultView.HTMLElement) ||
        parent.closest('script, style, textarea, select, [contenteditable="false"]')) continue;
    const start = range.startContainer === node ? range.startOffset : 0;
    const end = range.endContainer === node ? range.endOffset : node.length;
    if (start < end) parts.push({ node, start, end });
  }
  if (!parts.length) return;
  const backwards = current.anchorNode === range.endContainer && current.anchorOffset === range.endOffset;
  const spans = parts.map(({ node, start, end }) => {
    let span = node.parentElement;
    if (span.localName !== 'span' || span.childNodes.length !== 1 || start !== 0 || end !== node.length) {
      span = page.createElement('span');
      const piece = page.createRange();
      piece.setStart(node, start);
      piece.setEnd(node, end);
      piece.surroundContents(span);
    }
    span.style.setProperty('font-size', size, 'important');
    return span;
  });
  const first = spans[0].firstChild;
  const last = spans.at(-1).lastChild;
  if (backwards) current.setBaseAndExtent(last, last.length, first, 0);
  else current.setBaseAndExtent(first, 0, last, last.length);
}

function normalizeHeadings() {
  if (!readBody || conflict) return;
  const headings = page.body.querySelectorAll('h1, h2, h3, h4, h5');
  if (!headings.length) {
    status.textContent = 'No H1–H5 headings';
    return;
  }
  const view = page.defaultView;
  for (const heading of headings) {
    applyParagraphTypography(heading);
    heading.style.setProperty('color', normalizedHeadingColor, 'important');
    const color = view.getComputedStyle(heading).color;
    for (const element of [heading, ...heading.querySelectorAll('*')]) {
      if (!(element instanceof view.HTMLElement)) continue;
      const style = view.getComputedStyle(element);
      if (style.color !== color) element.style.setProperty('color', 'inherit', 'important');
      if (style.webkitTextFillColor && style.webkitTextFillColor !== color) {
        element.style.setProperty('-webkit-text-fill-color', 'currentColor', 'important');
      }
    }
  }
  schedule();
}

function formatParagraph(tag) {
  if (conflict || !focusSelection()) return;
  const current = page.getSelection();
  if (!current.rangeCount) return;
  const first = paragraphAt(current.anchorNode);
  const source = first === paragraphAt(current.focusNode) ? first : null;
  const existing = new Set(page.body.querySelectorAll(tag));
  page.execCommand('formatBlock', false, tag);
  if (current.rangeCount) {
    const range = current.getRangeAt(0);
    for (const block of page.body.querySelectorAll(tag)) {
      if (existing.has(block) || !range.intersectsNode(block)) continue;
      if (source && !source.isConnected && block === paragraphAt(current.anchorNode)) {
        for (const attr of source.attributes) {
          if (!block.hasAttributeNS(attr.namespaceURI, attr.localName)) {
            block.setAttributeNS(attr.namespaceURI, attr.name, attr.value);
          }
        }
      }
      applyParagraphTypography(block);
    }
  }
  rememberSelection();
  schedule();
}

function schedule() {
  clearTimeout(timer);
  if (conflict) return;
  status.textContent = 'Editing…';
  timer = setTimeout(flush, delay);
}

function flush() {
  clearTimeout(timer);
  if (!readBody || inFlight || conflict) return;
  const body = readBody();
  if (body === acknowledgedBody) {
    status.textContent = 'Synced';
    if (queuedSave) {
      queuedSave = false;
      vscode.postMessage({ type: 'save' });
    }
    if (queuedSource) {
      queuedSource = false;
      openSourceDialog();
    }
    if (queuedPrint) {
      queuedPrint = false;
      vscode.postMessage({ type: 'print' });
    }
    return;
  }
  sendEdit(body);
}

function requestEditorShortcut(event) {
  if (!dialog.open && findBar.handleShortcut(event)) return;
  if (matchesShortcut(event, 'copyPath', 'shift+alt+c')) {
    event.preventDefault();
    event.stopPropagation();
    if (!event.repeat) vscode.postMessage({ type: 'copyPath' });
    return;
  }
  if (matchesShortcut(event, 'save', 'mod+s')) {
    event.preventDefault();
    if (conflict) return;
    queuedSave = true;
    flush();
    return;
  }
  if (event.target.ownerDocument === page && !conflict) {
    for (const [action, fallback] of [['bold', 'mod+b'], ['italic', 'mod+i'], ['underline', 'mod+u'], ['undo', 'mod+z'], ['redo', ['mod+y', 'mod+shift+z']]]) {
      if (matchesShortcut(event, action, fallback)) {
        event.preventDefault();
        command(action);
        return;
      }
      if (hasShortcutOverride(action) && matchesShortcut(event, '', fallback)) event.preventDefault();
    }
  }
}

function useHeadingShortcut(event) {
  const level = headingLevelForShortcut(event);
  if (!level || !page?.body || !readBody || conflict) return;
  const heading = 'h' + level;
  const current = page.getSelection();
  if (!current.rangeCount || !page.body.contains(current.anchorNode) || !page.body.contains(current.focusNode)) return;
  const first = paragraphAt(current.anchorNode);
  const block = first === paragraphAt(current.focusNode) ? first : null;
  event.preventDefault();
  event.stopPropagation();
  if (event.repeat) return;
  rememberSelection();
  formatParagraph(block?.localName === heading ? 'p' : heading);
}

document.addEventListener('keydown', requestEditorShortcut);

function sendEdit(body, raw = false) {
  inFlight = { body, raw };
  if (raw) canvas.inert = toolbar.inert = true;
  status.textContent = 'Syncing…';
  vscode.postMessage({ type: 'edit', version, body, raw });
}

function showConflict() {
  clearTimeout(timer);
  queuedPrint = false;
  queuedSource = false;
  queuedSave = false;
  byId('conflict').hidden = false;
  canvas.inert = false;
  toolbar.inert = false;
  conflict = true;
  paragraphControls.refresh();
  codeControls.refresh();
  findBar.updateControls();
  status.textContent = 'Source changed';
}

window.addEventListener('message', ({ data: message }) => {
  if (message.type === 'refresh') {
    if (conflict || inFlight || message.version < version || (readBody && readBody() !== acknowledgedBody)) {
      status.textContent = 'Refresh paused · Finish editing first';
      return;
    }
    displayDocument(message);
  } else if (message.type === 'snapshot') {
    if (message.version <= version) return;
    if (conflict || inFlight || (readBody && readBody() !== acknowledgedBody)) showConflict();
    else displayDocument(message);
  } else if (message.type === 'reload') {
    inFlight = undefined;
    conflict = false;
    canvas.inert = false;
    byId('conflict').hidden = true;
    displayDocument(message);
  } else if (message.type === 'ack' && inFlight) {
    version = message.version;
    acknowledgedBody = inFlight.body;
    inFlight = undefined;
    if (message.html && !conflict) {
      canvas.inert = false;
      displayDocument(message);
    } else {
      flush();
    }
  } else if (message.type === 'conflict') {
    showConflict();
  } else if (message.type === 'retry') {
    if (inFlight?.raw) showConflict();
    else {
      inFlight = undefined;
      queuedPrint = false;
      queuedSave = false;
      status.textContent = 'Sync failed';
    }
  } else if (message.type === 'config') {
    delay = message.delay;
  } else if (message.type === 'codeCopied' && document.documentElement.hasAttribute('data-file-editor-notifications')) {
    status.textContent = '已复制代码';
  }
});

function button(group, label, title, action) {
  const item = document.createElement('button');
  item.type = 'button';
  item.textContent = label;
  item.title = title;
  item.setAttribute('aria-label', title);
  item.addEventListener('mousedown', event => event.preventDefault());
  item.addEventListener('click', action);
  group.append(item);
  return item;
}

function select(group, title, options, action, { showCurrent = false, icon } = {}) {
  const item = document.createElement('select');
  item.setAttribute('aria-label', title);
  item.title = title;
  item.add(new Option(title, ''));
  for (const [label, value] of options) item.add(new Option(label, value));
  item.addEventListener('change', () => {
    if (item.value) action(item.value);
    if (!showCurrent) item.value = '';
  });
  if (icon) {
    const control = document.createElement('label');
    control.className = 'compact-tool compact-select';
    control.title = title;
    const symbol = document.createElement('span');
    symbol.textContent = icon;
    symbol.setAttribute('aria-hidden', 'true');
    control.append(symbol, item);
    group.append(control);
  } else {
    group.append(item);
  }
  return item;
}

function group() {
  const element = document.createElement('div');
  element.className = 'tool-group';
  toolbar.append(element);
  return element;
}

function dialogForm(title, fields, apply, { cancelLabel = 'Cancel', applyLabel = 'Apply', lang = 'en' } = {}) {
  dialog.lang = lang;
  byId('dialog-title').textContent = title;
  dialog.querySelector('button[value="cancel"]').textContent = cancelLabel;
  dialog.querySelector('button[value="apply"]').textContent = applyLabel;
  const container = byId('fields');
  container.replaceChildren();
  const inputs = fields.map(field => {
    const label = document.createElement('label');
    label.textContent = field.label;
    const input = field.multiline ? document.createElement('textarea') : document.createElement('input');
    if (field.type) input.type = field.type;
    if (field.min != null) input.min = field.min;
    if (field.max != null) input.max = field.max;
    if (field.step != null) input.step = field.step;
    input.value = field.value ?? '';
    input.required = Boolean(field.required);
    label.append(input);
    container.append(label);
    return input;
  });
  dialog.returnValue = 'cancel';
  dialog.showModal();
  dialog.addEventListener('close', () => {
    if (dialog.returnValue === 'apply') apply(...inputs.map(input => input.value));
    else focusSelection();
  }, { once: true });
}

function insertMarkup(tag, attrs, content = '') {
  if (!page) return;
  const element = page.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) element.setAttribute(key, value);
  element.textContent = content;
  command('insertHTML', element.outerHTML);
}

function openCodeBlockDialog() {
  if (!canEditCanvas() || dialog.open) return;
  const range = selection?.cloneRange();
  const origin = range?.startContainer;
  const anchor = origin?.nodeType === Node.ELEMENT_NODE ? origin : origin?.parentElement;
  const figure = anchor?.closest(codeBlockSelector);
  const existing = figure?.contains(range.endContainer) ? figure : undefined;
  const pre = anchor?.closest('pre');
  dialogForm(existing ? '编辑代码块' : '插入代码块', [
    { label: '语言（可选）', value: existing?.querySelector('figcaption')?.textContent },
    { label: '代码', value: existing ? codeBlockText(existing) : range?.toString(), multiline: true }
  ], (language, text) => {
    if (!canEditCanvas() || (origin && !page.body.contains(origin)) || !focusSelection()) return;
    const current = page.getSelection();
    const block = createCodeBlock(language.trim(), text);
    let added = block;
    if (existing) {
      existing.replaceWith(block);
    } else {
      if (range) {
        if (pre?.contains(range.endContainer)) {
          range.setStartAfter(pre);
          range.collapse(true);
        }
        current.removeAllRanges();
        current.addRange(range);
      }
      const before = new Set(page.body.querySelectorAll(codeBlockSelector));
      // Treat the figure as a unit while Chromium inserts it beside existing blocks.
      block.contentEditable = 'false';
      if (!page.execCommand('insertHTML', false, block.outerHTML)) return;
      added = [...page.body.querySelectorAll(codeBlockSelector)].find(item => !before.has(item));
      added?.removeAttribute('contenteditable');
    }
    const inserted = added?.querySelector('code');
    if (inserted) current.collapse(inserted, inserted.textContent ? inserted.childNodes.length : 0);
    rememberSelection();
    schedule();
  }, { cancelLabel: '取消', applyLabel: existing ? '应用' : '插入', lang: 'zh-CN' });
}

function createCodeBlock(language, text) {
  const figure = page.createElement('figure');
  figure.setAttribute('data-file-editor-code-block', '');
  figure.style.cssText = 'box-sizing: border-box; margin: 1em 0; padding: 12px 16px; max-width: 100%; ' +
    'border-radius: 8px; background: #f2f4f7; color: #243343; font-family: ui-monospace, Consolas, monospace;';
  const pre = page.createElement('pre');
  pre.style.cssText = 'margin: 0; padding: 0; border: 0; background: transparent; color: inherit; ' +
    'font: inherit; line-height: 1.5; white-space: pre; overflow-x: auto;';
  const code = page.createElement('code');
  code.style.cssText = 'padding: 0; background: transparent; color: inherit; font: inherit; white-space: inherit;';
  if (language) {
    const caption = page.createElement('figcaption');
    caption.contentEditable = 'false';
    caption.textContent = language;
    caption.style.cssText = 'display: inline-block; margin: 0 0 8px; padding: 2px 8px; border-radius: 4px; ' +
      'background: #fff; color: #243343; font-size: .85em;';
    const name = language.toLowerCase().replace(/[^a-z0-9+#.-]+/g, '-');
    if (name) code.className = 'language-' + name;
    figure.append(caption);
  }
  if (text) code.textContent = text;
  else code.append(page.createElement('br'));
  pre.append(code);
  figure.append(pre);
  return figure;
}

function allowedUrl(value, image = false) {
  const text = value.trim();
  if (!text) return '';
  const scheme = text.match(/^([a-z][a-z\d+.-]*):/i)?.[1].toLowerCase();
  if (!scheme || ['http', 'https'].includes(scheme) ||
      (!image && ['mailto', 'tel'].includes(scheme)) || (image && /^data:image\/[\w.+-]+[;,]/i.test(text))) return text;
  status.textContent = 'Unsupported URL scheme';
  return '';
}

const history = group();
button(history, '↶', 'Undo', () => command('undo'));
button(history, '↷', 'Redo', () => command('redo'));

const format = group();
const paragraphMenu = select(format, 'Paragraph', [['Normal', 'p'], ['H1', 'h1'], ['H2', 'h2'], ['H3', 'h3'],
  ['H4', 'h4'], ['H5', 'h5'], ['H6', 'h6'], ['Quote', 'blockquote'], ['Code block', 'pre']], formatParagraph,
  { showCurrent: true, icon: 'H' });
select(format, 'Font', [['Arial', 'Arial'], ['Georgia', 'Georgia'], ['Times New Roman', 'Times New Roman'],
  ['Verdana', 'Verdana'], ['Courier New', 'Courier New'], ['System', 'system-ui']], value => command('fontName', value), { icon: 'Aa' });
select(format, 'Size', [['10 px', '1'], ['13 px', '2'], ['16 px', '3'], ['18 px', '4'], ['24 px', '5'],
  ['32 px', '6'], ['48 px', '7'], ['Custom…', 'custom']], value => {
  if (value === 'custom') {
    dialogForm('Font size', [{ label: 'Size in pixels', type: 'number', min: 1, step: 'any', required: true }], setCustomFontSize);
  } else {
    command('fontSize', value);
  }
}, { icon: 'A↕' });

const marks = group();
for (const [label, title, action] of [['B', 'Bold', 'bold'], ['I', 'Italic', 'italic'],
  ['U', 'Underline', 'underline'], ['S', 'Strikethrough', 'strikeThrough']]) {
  button(marks, label, title, () => command(action)).classList.add('compact-tool', 'toolbar-glyph', action);
}
const colorPicker = document.createElement('div');
colorPicker.id = 'color-picker';
colorPicker.className = 'color-picker';
colorPicker.setAttribute('role', 'group');
colorPicker.hidden = true;
document.body.append(colorPicker);
let activeColorButton;
let colorSelection;

const swatches = document.createElement('div');
swatches.className = 'color-swatches';
colorPicker.append(swatches);
for (const color of [
  '#000000', '#404040', '#666666', '#999999', '#b3b3b3', '#cccccc', '#ffffff',
  '#a00000', '#ff0000', '#ff9900', '#ffff00', '#00cc00', '#00cccc', '#3877d6',
  '#0000ff', '#8b00ff', '#ff00ff', '#e7b5a6', '#f4c7c3', '#fce5cd', '#fff2cc',
  '#d9ead3', '#d0e0e3', '#c9daf8', '#cfe2f3', '#d9d2e9', '#ead1dc', '#dd7e6b',
  '#ea9999', '#f9cb9c', '#ffe599', '#b6d7a8', '#a2c4c9', '#a4c2f4', '#9fc5e8',
  normalizedHeadingColor
]) {
  const item = button(swatches, '', color.toUpperCase(), () => applyColor(color));
  item.style.setProperty('--swatch', color);
}
const customColor = document.createElement('label');
customColor.className = 'custom-color';
customColor.textContent = 'Hex';
const hexColor = document.createElement('input');
hexColor.type = 'text';
hexColor.placeholder = '#RRGGBB';
hexColor.maxLength = 7;
hexColor.spellcheck = false;
hexColor.addEventListener('input', () => {
  if (/^#?[0-9a-f]{6}$/i.test(hexColor.value)) applyColor('#' + hexColor.value.replace(/^#/, ''));
});
customColor.append(hexColor);
colorPicker.append(customColor);

function applyColor(color) {
  const trigger = activeColorButton;
  if (!trigger) return;
  if (colorSelection && page.body.contains(colorSelection.commonAncestorContainer)) {
    selection = colorSelection;
  }
  closeColorPicker();
  trigger.style.setProperty('--mark-color', color);
  command(trigger.dataset.command, color);
}

function closeColorPicker() {
  if (!activeColorButton) return;
  activeColorButton.setAttribute('aria-expanded', 'false');
  activeColorButton = undefined;
  colorSelection = undefined;
  colorPicker.hidden = true;
}

function dismissColorPicker(event) {
  if (!activeColorButton || colorPicker.contains(event.target) || activeColorButton.contains(event.target)) return;
  if (event.button === 0 && activeColorButton.dataset.command === 'foreColor' && canEditCanvas() &&
      colorSelection && !colorSelection.collapsed && page.body.contains(colorSelection.commonAncestorContainer)) {
    applyColor(activeColorButton.style.getPropertyValue('--mark-color'));
  } else {
    closeColorPicker();
  }
}

for (const [icon, title, action, color] of [
  ['A', 'Text color', 'foreColor', '#3877d6'],
  ['◆', 'Text background color', 'hiliteColor', '#ffe599']
]) {
  const trigger = button(marks, icon, title, () => {
    const wasOpen = activeColorButton === trigger;
    closeColorPicker();
    if (wasOpen) return;
    activeColorButton = trigger;
    colorSelection = selection?.cloneRange();
    trigger.setAttribute('aria-expanded', 'true');
    colorPicker.setAttribute('aria-label', title);
    hexColor.value = '';
    colorPicker.hidden = false;
    const box = trigger.getBoundingClientRect();
    colorPicker.style.left = Math.max(6, Math.min(box.left, window.innerWidth - colorPicker.offsetWidth - 6)) + 'px';
    colorPicker.style.top = Math.max(6, box.bottom + colorPicker.offsetHeight + 6 <= window.innerHeight
      ? box.bottom + 4 : box.top - colorPicker.offsetHeight - 4) + 'px';
    swatches.firstElementChild.focus({ preventScroll: true });
  });
  trigger.classList.add('color-trigger');
  trigger.dataset.command = action;
  trigger.style.setProperty('--mark-color', color);
  trigger.setAttribute('aria-controls', colorPicker.id);
  trigger.setAttribute('aria-expanded', 'false');
}
document.addEventListener('pointerdown', dismissColorPicker);
document.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || !activeColorButton) return;
  event.preventDefault();
  const trigger = activeColorButton;
  closeColorPicker();
  trigger.focus();
});
window.addEventListener('resize', closeColorPicker);
button(marks, 'Clear', 'Clear formatting', () => command('removeFormat'));

const layout = group();
select(layout, 'Align', [['Left', 'justifyLeft'], ['Center', 'justifyCenter'],
  ['Right', 'justifyRight'], ['Justify', 'justifyFull']], value => command(value));
button(layout, '• List', 'Bulleted list', () => command('insertUnorderedList'));
button(layout, '1. List', 'Numbered list', () => command('insertOrderedList'));
button(layout, '⇤', 'Decrease indent', () => command('outdent'));
button(layout, '⇥', 'Increase indent', () => command('indent'));

const insert = group();
const linkButton = button(insert, '', 'Insert link', () => {
  const selected = selection?.toString() || '';
  dialogForm('Insert link', [{ label: 'URL', required: true }, { label: 'Text', value: selected }], (url, label) => {
    const href = allowedUrl(url);
    if (href) insertMarkup('a', { href }, label || href);
  });
});
linkButton.classList.add('compact-tool', 'toolbar-glyph', 'link-icon');
button(insert, 'Image', 'Insert image', () => {
  dialogForm('Insert image', [{ label: 'URL or relative path', required: true }, { label: 'Alternative text' }], (url, alt) => {
    const src = allowedUrl(url, true);
    if (src) insertMarkup('img', { src, alt });
  });
});
button(insert, 'Media', 'Insert video or audio', () => {
  dialogForm('Insert video or audio', [{ label: 'URL or relative path', required: true }], url => {
    const src = allowedUrl(url, true);
    if (src) insertMarkup(/\.(mp3|ogg|wav|m4a|aac|flac)(?:[?#]|$)/i.test(src) ? 'audio' : 'video', { src, controls: '' });
  });
});
const tableButton = button(insert, '', '插入表格', () => {
  dialogForm('插入表格', [{ label: '行数', type: 'number', value: '2', min: 1, max: 30, required: true },
    { label: '列数', type: 'number', value: '2', min: 1, max: 20, required: true }], (rows, columns) => {
    if (!canEditCanvas()) return;
    const tables = new Set(page.body.querySelectorAll('table'));
    command('insertHTML', createHtmlTable(page, Number(rows), Number(columns)).outerHTML);
    const added = [...page.body.querySelectorAll('table')].find(table => !tables.has(table));
    if (added) {
      // Chromium discards styles that match the page when it inserts HTML.
      styleInsertedTable(added);
      focusTableCell(added.rows[0]?.cells[0]);
    }
  }, { cancelLabel: '取消', applyLabel: '插入', lang: 'zh-CN' });
});
tableButton.lang = 'zh-CN';
tableButton.classList.add('compact-tool', 'table-icon');
const codeButton = button(insert, '</>', '插入代码块', openCodeBlockDialog);
codeButton.lang = 'zh-CN';
codeButton.classList.add('compact-tool', 'toolbar-glyph', 'code-icon');
select(insert, 'Symbols', [...'©®™€£¥¢§¶°±×÷→←✓…—'].map(character => [character, character]),
  value => command('insertText', value));
button(insert, '', 'Normalize all H1–H5 headings', normalizeHeadings).classList.add('compact-tool', 'normalize-headings');

function openSourceDialog() {
  if (dialog.open) return;
  const original = acknowledgedBody;
  const originalVersion = version;
  dialogForm('Edit body HTML', [{ label: 'HTML', value: original, multiline: true }], body => {
    if (body === original) return;
    if (version !== originalVersion || conflict) {
      inFlight = { body, raw: true };
      showConflict();
      return;
    }
    sendEdit(body, true);
  });
}
byId('source').addEventListener('click', () => {
  if (conflict) return;
  queuedSource = true;
  flush();
});
byId('fullscreen').addEventListener('click', () => vscode.postMessage({ type: 'fullscreen' }));
byId('print').addEventListener('click', () => {
  if (conflict) return;
  queuedPrint = true;
  flush();
});
byId('copy').addEventListener('click', async () => {
  const body = inFlight?.raw ? inFlight.body : readBody?.();
  if (body == null) return;
  try {
    await navigator.clipboard.writeText(body);
    status.textContent = 'Draft copied';
  } catch {
    dialogForm('Copy draft HTML', [{ label: 'HTML', value: body, multiline: true }], () => {});
  }
});
byId('reload').addEventListener('click', () => vscode.postMessage({ type: 'reload' }));
initializeCanvas();


