import { isLineMarkShortcut, onLineMarkRequest, setupLineMarkButton } from './line-mark-button.mjs';

const blocks = 'p, h1, h2, h3, h4, h5, h6, li, blockquote, th, td, dt, dd, pre, div[data-block], .layout-paragraph, .textLayer, .paragraph';
const ignored = 'script, style, .vditor-ir__marker, .vditor-ir__marker--pre, .vditor-copy, .cm-gutters, .paragraph-marker';

function fingerprint(text) {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619);
  return hash >>> 0;
}

function measureBlocks(root, accepts) {
  const records = new Map();
  const byText = new Map();
  const getBlock = element => {
    const block = element.closest(blocks);
    return root.contains(block) ? block : root;
  };
  const recordFor = element => {
    if (!records.has(element)) records.set(element, { element, length: 0, pieces: [] });
    return records.get(element);
  };
  const walker = root.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const node = walker.currentNode;
    const parent = node.parentElement;
    if (!accepts(parent) || parent.closest(ignored) || !node.length || (!node.data.trim() && parent.matches('ul, ol, table, thead, tbody, tr, .vditor-reset'))) continue;
    const record = recordFor(getBlock(parent));
    const piece = { node, offset: record.length, record };
    record.pieces.push(piece);
    record.length += node.length;
    byText.set(node, piece);
  }
  for (const element of root.querySelectorAll('p, h1, h2, h3, h4, h5, h6, li, td, th, .paragraph, .layout-paragraph')) {
    if (accepts(element) && !element.textContent.trim() && !element.querySelector('p, li') && !element.closest(ignored)) recordFor(element);
  }
  const items = [...records.values()].sort((a, b) => a.element.compareDocumentPosition(b.element) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1);
  const byHash = new Map();
  for (const [index, record] of items.entries()) {
    record.index = index;
    record.text = record.pieces.map(piece => piece.node.data).join('');
    record.hash = fingerprint(record.element.localName + '\n' + record.text);
    if (!byHash.has(record.hash)) byHash.set(record.hash, []);
    byHash.get(record.hash).push(record);
  }
  return { byHash, byText, getBlock, items, records };
}

const center = rect => (rect.top + rect.bottom) / 2;
const sameRow = (left, right) => Math.abs(center(left) - center(right)) < Math.min(left.height, right.height) * .45;
const pack = (record, offset) => ({ index: record.index, hash: record.hash, offset });

function locateBlock(layout, mark) {
  const indexed = layout.items[mark.index];
  if (indexed?.hash === mark.hash) return indexed;
  const matches = layout.byHash.get(mark.hash);
  return matches?.reduce((best, item) => Math.abs(item.index - mark.index) < Math.abs(best.index - mark.index) ? item : best);
}

function changedSpan(before, after, equal) {
  let start = 0;
  let oldEnd = before.length;
  let newEnd = after.length;
  while (start < oldEnd && start < newEnd && equal(before[start], after[start])) start++;
  while (oldEnd > start && newEnd > start && equal(before[oldEnd - 1], after[newEnd - 1])) {
    oldEnd--;
    newEnd--;
  }
  return { start, oldEnd, newEnd };
}

function adjustedOffset({ start, oldEnd, newEnd }, offset) {
  if (offset < start) return offset;
  if (offset >= oldEnd) return offset + newEnd - oldEnd;
  return Math.min(offset, newEnd);
}

const sameChar = (a, b) => a === b;
const atOffset = (record, offset) => pack(record, Math.min(Math.max(0, record.length - 1), offset));

// Vditor can rebuild a whole paragraph or list on each keystroke. Match the
// unchanged edges before looking up text that might also occur elsewhere.
function remapMarks(layout, next, marks, editable) {
  const before = layout.items;
  const after = next.items;
  const { start, oldEnd, newEnd } = changedSpan(before, after, (a, b) => a.hash === b.hash);
  const changes = new Map();
  let moved = false;

  // Enter or Backspace can split or join a paragraph containing several
  // marked lines. Map their character positions through the edit together.
  let reshaped;
  if (editable && oldEnd !== newEnd && Math.min(oldEnd, newEnd) === start + 1) {
    const text = (items, end) => items.slice(start, end).map(item => item.text).join('\n');
    reshaped = changedSpan(text(before, oldEnd), text(after, newEnd), sameChar);
  }

  for (const mark of marks) {
    const previous = locateBlock(layout, mark);
    if (!previous) continue;
    const index = previous.index;
    let current = next.records.get(previous.element);
    let offset = mark.offset;
    if (reshaped && index >= start && index < oldEnd) {
      for (let i = start; i < index; i++) offset += before[i].length + 1;
      offset = adjustedOffset(reshaped, offset);
      let i = start;
      while (i + 1 < newEnd && offset > after[i].length) offset -= after[i++].length + 1;
      current = after[i];
    } else {
      if (!current) {
        if (index < start) current = after[index];
        else if (index >= oldEnd) current = after[index + newEnd - oldEnd];
        else {
          // A moved paragraph can still be identified by its text inside
          // the changed region. Only editable views can replace text in place.
          current = locateBlock(next, mark);
          if (editable && oldEnd === newEnd && (!current || current.index < start || current.index >= newEnd)) {
            current = after[index];
          }
        }
      }
      if (!current || (current.hash === mark.hash && current.index === mark.index)) continue;
      if (previous.text !== current.text) {
        if (!changes.has(previous)) changes.set(previous, changedSpan(previous.text, current.text, sameChar));
        offset = adjustedOffset(changes.get(previous), offset);
      }
    }
    Object.assign(mark, atOffset(current, offset));
    moved = true;
  }
  return moved;
}

function charRect(range, node, offset) {
  const start = Math.min(offset, node.length - 1);
  range.setStart(node, start);
  range.setEnd(node, start + 1);
  return range.getClientRects()[0];
}

function resolveMarks(layout, marks, range) {
  const rows = [];
  for (const mark of marks) {
    const record = locateBlock(layout, mark);
    if (!record) continue;
    const piece = record.pieces.find(item => mark.offset < item.offset + item.node.length) || record.pieces.at(-1);
    const rect = piece ? charRect(range, piece.node, Math.max(0, mark.offset - piece.offset)) : record.element.getClientRects()[0];
    if (rect?.height) rows.push({ mark, record, rect });
  }
  return rows;
}

function selectedRows(layout, selection, probe) {
  if (selection.collapsed) {
    const node = selection.startContainer;
    const piece = layout.byText.get(node);
    const owner = node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement;
    const record = piece?.record || layout.records.get(layout.getBlock(owner));
    if (!record) return [];
    let offset = piece ? Math.min(selection.startOffset, piece.node.length - 1) : 0;
    const caret = selection.getClientRects()[0];
    let rect = piece ? charRect(probe, node, offset) : caret || record.element.getClientRects()[0];
    if (piece && caret?.height && rect?.height && !sameRow(caret, rect) && offset > 0) {
      const before = charRect(probe, node, offset - 1);
      if (before?.height && sameRow(caret, before)) {
        rect = before;
        offset--;
      }
    }
    return rect?.height ? [{ rect, mark: pack(record, (piece?.offset || 0) + offset) }] : [];
  }

  const rows = [];
  const add = (rect, record, offset) => {
    if (rect?.height) rows.push({ rect, mark: pack(record, offset) });
  };
  for (const record of layout.items) {
    if (!selection.intersectsNode(record.element)) continue;
    if (!record.pieces.length) add(record.element.getClientRects()[0], record, 0);
    for (const { node, offset } of record.pieces) {
      if (!selection.intersectsNode(node)) continue;
      const from = node === selection.startContainer ? selection.startOffset : 0;
      const to = node === selection.endContainer ? selection.endOffset : node.length;
      if (from >= to) continue;
      probe.setStart(node, from);
      probe.setEnd(node, to);
      const rects = [...probe.getClientRects()].filter(rect => rect.width && rect.height);
      for (const rect of rects) {
        let first = from;
        let last = to - 1;
        while (first < last) {
          const middle = Math.floor((first + last) / 2);
          const box = charRect(probe, node, middle);
          if (box && center(box) < center(rect) - rect.height * .45) first = middle + 1;
          else last = middle;
        }
        add(rect, record, offset + first);
      }
    }
  }
  rows.sort((a, b) => center(a.rect) - center(b.rect));
  return rows.filter((row, index) => !index || !sameRow(row.rect, rows[index - 1].rect));
}

export function bindLineMarks({ activeRoot, cacheId, frame, observe, viewport, onMarkedRows, editable, accepts = () => true }) {
  const source = frame?.contentDocument || document;
  const getKey = () => (typeof cacheId === 'function' ? cacheId() : cacheId) + '-line-marks';
  let key;
  const layer = document.createElement('div');
  layer.className = 'markdown-line-marks';
  layer.setAttribute('aria-hidden', 'true');
  document.body.append(layer);
  let marks = [];
  function readMarks() {
    const current = getKey();
    if (current === key) return;
    key = current;
    marks = [];
    try {
      const saved = JSON.parse(localStorage.getItem(key));
      if (Array.isArray(saved)) marks = saved.filter(mark => mark && ['index', 'hash', 'offset'].every(field => Number.isSafeInteger(mark[field]) && mark[field] >= 0));
    } catch { }
    layout = undefined;
    layoutChanged = true;
  }

  const range = source.createRange();
  const listeners = new AbortController();
  const options = { capture: true, signal: listeners.signal };
  let root;
  let layout;
  let layoutChanged = true;
  let scheduled;
  let lastPoint;

  function getLayout() {
    readMarks();
    const active = activeRoot();
    if (!active) return;
    if (layoutChanged || root !== active) {
      const next = measureBlocks(active, accepts);
      if (layout && root === active && marks.length && remapMarks(layout, next, marks, editable ?? active.isContentEditable)) {
        storeMarks();
      }
      root = active;
      layout = next;
      layoutChanged = false;
    }
    return layout;
  }

  function storeMarks() {
    try {
      if (marks.length) localStorage.setItem(key, JSON.stringify(marks));
      else localStorage.removeItem(key);
    } catch { }
  }

  function paint() {
    scheduled = undefined;
    layer.replaceChildren();
    readMarks();
    if (!marks.length || !getLayout()) {
      onMarkedRows?.([]);
      return;
    }
    const target = viewport?.() || frame || root;
    const box = target.getBoundingClientRect();
    const scale = frame ? Number(source.defaultView.getComputedStyle(source.documentElement).zoom) || 1 : 1;
    const scrollTop = frame ? 0 : box.top + target.clientTop;
    const left = box.left + target.clientLeft;
    layer.style.left = `${left}px`;
    layer.style.top = `${box.top + target.clientTop}px`;
    layer.style.width = `${target.clientWidth}px`;
    layer.style.height = `${target.clientHeight}px`;
    const rows = resolveMarks(layout, marks, range);
    const painted = [];
    const indicators = [];
    for (const row of rows) {
      const y = center(row.rect) * scale - scrollTop;
      if (y < 0 || y >= target.clientHeight || painted.some(rect => sameRow(rect, row.rect))) continue;
      painted.push(row.rect);
      const strip = document.createElement('div');
      strip.className = 'markdown-line-mark';
      const lineHeight = Number.parseFloat(source.defaultView.getComputedStyle(row.record.element).lineHeight) || row.rect.height;
      strip.style.top = `${y}px`;
      strip.style.height = `${Math.max(row.rect.height, Math.min(lineHeight, row.rect.height * 1.5)) * scale}px`;
      const dot = document.createElement('span');
      dot.className = 'file-line-mark-dot';
      if (onMarkedRows) indicators.push({ y, dot, strip });
      else strip.append(dot);
      layer.append(strip);
    }
    onMarkedRows?.(indicators);
  }

  function refresh() {
    if (scheduled) return;
    scheduled = requestAnimationFrame(paint);
  }

  source.addEventListener('pointerdown', event => {
    if (event.target.closest?.('[data-line-mark-button]')) return;
    lastPoint = activeRoot()?.contains(event.target) ? [event.clientX, event.clientY] : undefined;
  }, options);
  function toggleSelection() {
    const selection = source.getSelection();
    const active = activeRoot();
    if (!active) return;
    const current = selection?.rangeCount && active.contains(selection.anchorNode) && active.contains(selection.focusNode) ? selection.getRangeAt(0) : undefined;
    const layout = getLayout();
    let rows = current ? selectedRows(layout, current, range) : [];
    if (!rows.length && lastPoint) {
      const caret = source.caretRangeFromPoint?.(...lastPoint);
      if (caret && active.contains(caret.startContainer)) rows = selectedRows(layout, caret, range);
    }
    if (!rows.length) return;
    const existing = resolveMarks(layout, marks, range);
    const hits = rows.map(row => existing.filter(saved => sameRow(saved.rect, row.rect)).map(saved => saved.mark));
    if (hits.every(list => list.length)) {
      const remove = new Set(hits.flat());
      marks = marks.filter(mark => !remove.has(mark));
    } else {
      marks.push(...rows.filter((_, index) => !hits[index].length).map(row => row.mark));
    }
    storeMarks();
    refresh();
    return true;
  }

  onLineMarkRequest(() => {
    // EPUB can have multiple chapters mounted at the same time.
    if (frame && document.activeElement !== frame && !source.hasFocus()) return;
    toggleSelection();
  }, listeners.signal);
  source.addEventListener('keydown', event => {
    if (!isLineMarkShortcut(event) || event.repeat || event.target.closest?.('input, textarea, button, select')) return;
    if (toggleSelection()) {
      event.preventDefault();
      event.stopPropagation();
    }
  }, options);

  const resize = new ResizeObserver(refresh);
  const mutation = new MutationObserver(() => {
    layoutChanged = true;
    refresh();
  });
  for (const surface of observe || [activeRoot()]) {
    if (!surface) continue;
    resize.observe(surface);
    mutation.observe(surface, { subtree: true, childList: true, characterData: true });
    mutation.observe(surface.parentElement, { attributes: true, attributeFilter: ['style', 'class'] });
  }
  if (frame) resize.observe(frame);
  source.addEventListener('scroll', refresh, options);
  if (frame) document.addEventListener('scroll', refresh, options);
  source.addEventListener('load', refresh, options);
  source.fonts?.ready.then(() => { if (!listeners.signal.aborted) refresh(); });
  refresh();
  return () => {
    listeners.abort();
    resize.disconnect();
    mutation.disconnect();
    cancelAnimationFrame(scheduled);
    layer.remove();
  };
}

if (document.body?.dataset.lineMarksFile) {
  const button = document.querySelector('[data-line-mark-button]');
  if (button) setupLineMarkButton(button, document.body.dataset.lineMarksLanguage);
  const rootSelector = document.body.dataset.lineMarksRoot;
  if (rootSelector) {
    const root = document.querySelector(rootSelector);
    if (root) bindLineMarks({
      activeRoot: () => root,
      editable: rootSelector === '#slide',
      cacheId: () => document.body.dataset.lineMarksFile + (root.dataset.lineMarksSection || ''),
      viewport: () => document.querySelector(document.body.dataset.lineMarksViewport || rootSelector),
      accepts: element => !root.matches('#viewer') || !!element.closest('.textLayer'),
    });
  }
  const attach = frame => bindLineMarks({
    activeRoot: () => frame.contentDocument?.body,
    cacheId: document.body.dataset.lineMarksFile,
    frame,
  });
  const frame = document.querySelector('#canvas iframe, #preview-document');
  if (frame) {
    if (frame.id === 'preview-document') {
      const preview = document.getElementById('fve-first-frame');
      if (preview) {
        if (frame.contentDocument?.readyState === 'complete') preview.remove();
        else frame.addEventListener('load', () => preview.remove(), { once: true });
      }
      globalThis.acquireVsCodeApi?.()?.postMessage({ type: 'fileEditorShortcutsReady' });
    }
    let dispose;
    const reload = () => {
      dispose?.();
      if (frame.contentDocument?.URL === 'about:srcdoc' && frame.contentDocument.body) dispose = attach(frame);
    };
    frame.addEventListener('load', reload);
    reload();
  }
}
