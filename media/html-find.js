'use strict';

function createHtmlFind(bar) {
  const input = bar.querySelector('input');
  const count = bar.querySelector('[role="status"]');
  const previous = bar.querySelector('#find-previous');
  const next = bar.querySelector('#find-next');
  const colors = document.createElement('style');
  colors.textContent = '::highlight(file-editor-find) { background-color: #ffe998; color: #261f08; } ' +
    '::highlight(file-editor-find-current) { background-color: #f4a04e; color: #251903; }';
  let page;
  let runs;
  let matches = [];
  let current = -1;
  let timer;
  let returnFocus;
  const observer = new MutationObserver(invalidate);

  function attach(document) {
    page = document;
    page.head.append(colors);
    page.addEventListener('load', event => {
      if (event.target.localName === 'link') invalidate();
    }, true);
    if (!bar.hidden) watch();
  }

  function watch() {
    if (!page) return;
    observer.observe(page.body, { childList: true, subtree: true, characterData: true, attributes: true,
      attributeFilter: ['class', 'style', 'hidden', 'open'] });
    search(false);
  }

  function invalidate() {
    runs = undefined;
    if (bar.hidden) return;
    clearTimeout(timer);
    timer = setTimeout(() => search(false), 90);
  }

  function show() {
    if (bar.hidden) {
      returnFocus = document.activeElement;
      bar.hidden = false;
      watch();
    }
    input.focus();
    input.select();
  }

  function close() {
    bar.hidden = true;
    clearTimeout(timer);
    observer.disconnect();
    runs = undefined;
    matches = [];
    current = -1;
    paint();
    returnFocus?.focus({ preventScroll: true });
  }

  function search(reveal) {
    clearTimeout(timer);
    const query = input.value.trim().replace(/\s+/gu, ' ');
    if (page && query) runs ??= renderedTextRuns(page);
    matches = page && query ? findTextRanges(page, runs, query) : [];
    current = matches.length ? Math.min(reveal ? 0 : Math.max(current, 0), matches.length - 1) : -1;
    paint();
    if (reveal && current >= 0) revealMatch(matches[current]);
  }

  function move(offset) {
    if (!matches.length) return;
    current = (current + offset + matches.length) % matches.length;
    paintCurrent();
    revealMatch(matches[current]);
  }

  function paint() {
    const view = page?.defaultView;
    if (view?.CSS.highlights) {
      const highlights = new view.Highlight();
      for (const match of matches) highlights.add(match);
      view.CSS.highlights.set('file-editor-find', highlights);
    }
    paintCurrent();
  }

  function paintCurrent() {
    count.textContent = !input.value.trim() ? '' : current < 0 ? '无匹配' : (current + 1) + ' / ' + matches.length;
    previous.disabled = next.disabled = current < 0;
    const view = page?.defaultView;
    if (!view?.CSS.highlights) return;
    if (current < 0) {
      view.CSS.highlights.delete('file-editor-find-current');
      return;
    }
    const highlight = new view.Highlight(matches[current]);
    highlight.priority = 1;
    view.CSS.highlights.set('file-editor-find-current', highlight);
  }

  function handleShortcut(event) {
    if (event.isComposing) return false;
    if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'f') {
      event.preventDefault();
      show();
      return true;
    }
    if (event.key === 'Escape' && !bar.hidden) {
      event.preventDefault();
      close();
      return true;
    }
    return false;
  }

  input.addEventListener('input', event => { if (!event.isComposing) search(true); });
  input.addEventListener('compositionend', () => search(true));
  input.addEventListener('keydown', event => {
    if (event.key !== 'Enter' || event.isComposing) return;
    event.preventDefault();
    move(event.shiftKey ? -1 : 1);
  });
  previous.addEventListener('click', () => move(-1));
  next.addEventListener('click', () => move(1));
  bar.querySelector('#find-close').addEventListener('click', close);
  return { attach, handleShortcut };
}

function renderedTextRuns(page) {
  const runs = [];
  const view = page.defaultView;
  let text = '';
  let parts = [];

  function finishRun() {
    if (text.trim()) runs.push({ text, parts });
    text = '';
    parts = [];
  }

  function append(node) {
    for (const token of node.data.matchAll(/\s+|\S+/gu)) {
      const space = !token[0].trim();
      if (space && (!text || text.endsWith(' '))) continue;
      const start = text.length;
      text += space ? ' ' : token[0];
      parts.push({ node, offset: token.index, start, end: text.length });
    }
  }

  function visit(element) {
    if (element.matches('script, style, noscript, template, textarea, select, svg, iframe')) return;
    const style = view.getComputedStyle(element);
    if (style.display === 'none' || style.contentVisibility === 'hidden' || style.opacity === '0') return;
    const boundary = element.localName === 'br' ||
      (style.display !== 'inline' && style.display !== 'contents' && !style.display.startsWith('ruby'));
    if (boundary) finishRun();
    if (element.localName === 'details' && !element.open) {
      const summary = [...element.children].find(child => child.localName === 'summary');
      if (summary) visit(summary);
    } else {
      for (const child of element.childNodes) {
        if (child.nodeType === Node.ELEMENT_NODE) visit(child);
        else if (child.nodeType === Node.TEXT_NODE && style.visibility === 'visible') append(child);
      }
    }
    if (boundary) finishRun();
  }

  visit(page.body);
  finishRun();
  return runs;
}

function findTextRanges(page, runs, query) {
  const pattern = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'giu');
  const ranges = [];
  for (const { text, parts } of runs) {
    let index = 0;
    for (const match of text.matchAll(pattern)) {
      const start = match.index;
      const last = start + match[0].length - 1;
      while (start >= parts[index].end) index++;
      const first = parts[index];
      while (last >= parts[index].end) index++;
      const end = parts[index];
      const range = page.createRange();
      range.setStart(first.node, first.offset + start - first.start);
      range.setEnd(end.node, end.offset + last - end.start + 1);
      ranges.push(range);
    }
  }
  return ranges;
}

function revealMatch(range) {
  const target = range.startContainer.parentElement;
  target.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
  const page = target.ownerDocument;
  const view = page.defaultView;
  const scale = Number(view.getComputedStyle(page.documentElement).zoom) || 1;
  const rect = range.getClientRects()[0];
  if (!rect) return;
  const top = rect.top * scale;
  const left = rect.left * scale;
  view.scrollBy({
    top: top < 0 || rect.bottom * scale > view.innerHeight ? top - view.innerHeight / 2 : 0,
    left: left < 0 || rect.right * scale > view.innerWidth ? left - view.innerWidth / 2 : 0,
    behavior: 'instant'
  });
}
