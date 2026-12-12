'use strict';

function createHtmlFind(bar, canEdit, matchesShortcut) {
  const input = bar.querySelector('#find-query');
  const count = bar.querySelector('[role="status"]');
  const previous = bar.querySelector('#find-previous');
  const next = bar.querySelector('#find-next');
  const matchCase = bar.querySelector('#find-case');
  const wholeWord = bar.querySelector('#find-word');
  const regex = bar.querySelector('#find-regex');
  const replaceToggle = bar.querySelector('#find-replace-toggle');
  const replaceRow = bar.querySelector('#find-replace-row');
  const replacement = bar.querySelector('#find-replacement');
  const replaceOne = bar.querySelector('#find-replace-one');
  const replaceAll = bar.querySelector('#find-replace-all');
  const colors = document.createElement('style');
  colors.textContent = '::highlight(file-editor-find) { background-color: #ffe998; color: #261f08; } ' +
    '::highlight(file-editor-find-current) { background-color: #f4a04e; color: #251903; }';
  let page;
  let runs;
  let matches = [];
  let current = -1;
  let timer;
  let regexJob;
  let error = '';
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
    cancelRegex();
    if (bar.hidden) return;
    updateControls();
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
    cancelRegex();
    observer.disconnect();
    runs = undefined;
    matches = [];
    current = -1;
    paint();
    returnFocus?.focus({ preventScroll: true });
  }

  function search(reveal, after) {
    clearTimeout(timer);
    cancelRegex();
    error = '';
    const useRegex = pressed(regex);
    const query = useRegex ? input.value : input.value.trim().replace(/\s+/gu, ' ');
    const index = reveal ? 0 : Math.max(current, 0);
    const finish = positions => {
      matches = positions.length ? findTextRanges(page, runs, positions) : [];
      const nextIndex = after ? matches.findIndex(match => match.range.compareBoundaryPoints(0, after) >= 0) : -1;
      current = matches.length ? Math.min(nextIndex >= 0 ? nextIndex : index, matches.length - 1) : -1;
      paint();
      if (reveal && current >= 0) revealMatch(matches[current].range, bar);
    };
    if (!page || !query) {
      finish([]);
      return;
    }
    let pattern = useRegex ? query : query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (pressed(wholeWord)) pattern = '(?<![\\p{L}\\p{M}\\p{N}\\p{Pc}])(?:' + pattern + ')(?![\\p{L}\\p{M}\\p{N}\\p{Pc}])';
    const flags = pressed(matchCase) ? 'gu' : 'giu';
    try {
      new RegExp(pattern, flags);
    } catch {
      error = '无效正则';
      finish([]);
      return;
    }
    runs ??= renderedTextRuns(page);
    const args = [runs.map(run => run.text), pattern, flags];
    if (useRegex) searchRegex(args, finish);
    else finish(scanFindRuns(...args));
  }

  function cancelRegex() {
    if (!regexJob) return;
    regexJob.worker.terminate();
    clearTimeout(regexJob.timeout);
    regexJob = undefined;
  }

  function searchRegex(args, finish) {
    // A user-entered expression should never block the editor's UI thread.
    const code = scanFindRuns.toString() + '\nself.onmessage = ({ data }) => self.postMessage(scanFindRuns(...data));';
    const url = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
    let worker;
    try {
      worker = new Worker(url);
    } catch {
      error = '搜索失败';
      finish([]);
      return;
    } finally {
      URL.revokeObjectURL(url);
    }
    const fail = message => {
      if (regexJob?.worker !== worker) return;
      cancelRegex();
      error = message;
      finish([]);
    };
    regexJob = { worker, timeout: setTimeout(() => fail('搜索超时'), 2000) };
    matches = [];
    current = -1;
    paint();
    worker.onmessage = ({ data }) => {
      if (regexJob?.worker !== worker) return;
      cancelRegex();
      finish(data);
    };
    worker.onerror = () => fail('搜索失败');
    worker.postMessage(args);
  }

  function move(offset) {
    if (!runs || !matches.length) return;
    current = (current + offset + matches.length) % matches.length;
    paintCurrent();
    revealMatch(matches[current].range, bar);
  }

  function paint() {
    const view = page?.defaultView;
    if (view?.CSS.highlights) {
      const highlights = new view.Highlight();
      for (const match of matches) highlights.add(match.range);
      view.CSS.highlights.set('file-editor-find', highlights);
    }
    paintCurrent();
  }

  function paintCurrent() {
    updateControls();
    const view = page?.defaultView;
    if (!view?.CSS.highlights) return;
    if (current < 0) {
      view.CSS.highlights.delete('file-editor-find-current');
      return;
    }
    const highlight = new view.Highlight(matches[current].range);
    highlight.priority = 1;
    view.CSS.highlights.set('file-editor-find-current', highlight);
  }

  function updateControls() {
    count.textContent = error || (regexJob ? '搜索中…' : !input.value ? '' :
      current < 0 ? '无结果' : (current + 1) + ' / ' + matches.length);
    input.setAttribute('aria-invalid', String(error === '无效正则'));
    previous.disabled = next.disabled = !runs || current < 0;
    const available = runs && canEdit();
    replaceOne.disabled = !(available && matches[current]?.editable);
    replaceAll.disabled = !(available && matches.some(match => match.editable));
  }

  function replaceMatches(all) {
    if (!runs || !canEdit()) return;
    const selected = all ? matches.filter(match => match.editable).reverse() : [matches[current]];
    const selection = page.getSelection();
    let after;
    for (const match of selected) {
      if (!match?.editable) continue;
      const { range } = match;
      if (!page.body.contains(range.commonAncestorContainer)) continue;
      const value = pressed(regex) ? expandFindReplacement(match, replacement.value) : replacement.value;
      if (range.toString() === value) {
        after = range.cloneRange();
        after.collapse(false);
        continue;
      }
      page.body.focus({ preventScroll: true });
      selection.removeAllRanges();
      selection.addRange(range);
      page.execCommand(value ? 'insertText' : 'delete', false, value || null);
      if (selection.rangeCount) after = selection.getRangeAt(0).cloneRange();
    }
    replacement.focus({ preventScroll: true });
    observer.takeRecords();
    runs = undefined;
    search(!all, all ? undefined : after);
  }

  function pressed(button) {
    return button.getAttribute('aria-pressed') === 'true';
  }

  function handleShortcut(event) {
    if (event.isComposing) return false;
    if (matchesShortcut(event, 'replace', 'mod+h')) {
      event.preventDefault();
      show();
      if (canEdit()) {
        if (replaceRow.hidden) replaceToggle.click();
        else replacement.focus();
      }
      return true;
    }
    if (matchesShortcut(event, 'find', 'mod+f')) {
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
  for (const option of [matchCase, wholeWord, regex]) {
    option.addEventListener('click', () => {
      option.setAttribute('aria-pressed', String(!pressed(option)));
      search(true);
      input.focus({ preventScroll: true });
    });
  }
  replaceToggle.addEventListener('click', () => {
    replaceRow.hidden = !replaceRow.hidden;
    replaceToggle.setAttribute('aria-expanded', String(!replaceRow.hidden));
    replaceToggle.title = replaceRow.hidden ? '显示替换' : '隐藏替换';
    replaceToggle.setAttribute('aria-label', replaceToggle.title);
    (replaceRow.hidden ? input : replacement).focus();
  });
  replaceOne.addEventListener('click', () => replaceMatches(false));
  replaceAll.addEventListener('click', () => replaceMatches(true));
  replacement.addEventListener('keydown', event => {
    if (event.key !== 'Enter' || event.isComposing) return;
    event.preventDefault();
    replaceMatches(false);
  });
  bar.querySelector('#find-close').addEventListener('click', close);
  return { attach, handleShortcut, updateControls };
}

function renderedTextRuns(page) {
  const runs = [];
  const view = page.defaultView;
  let text = '';
  let parts = [];
  let skipped = [];

  function finishRun() {
    if (text.trim()) runs.push({ text, parts, skipped });
    text = '';
    parts = [];
    skipped = [];
  }

  function skipContent() {
    // A match may cross visually hidden markup, but a replacement must leave that markup intact.
    if (text && skipped.at(-1) !== text.length) skipped.push(text.length);
  }

  function append(node) {
    for (const token of node.data.matchAll(/\s+|\S+/gu)) {
      const space = !token[0].trim();
      if (space && !text) continue;
      const endOffset = token.index + token[0].length;
      if (space && text.endsWith(' ')) {
        if (skipped.at(-1) !== text.length) {
          const last = parts.at(-1);
          last.endNode = node;
          last.endOffset = endOffset;
        }
        continue;
      }
      const start = text.length;
      text += space ? ' ' : token[0];
      parts.push({ node, offset: token.index, endNode: node, endOffset, start, end: text.length });
    }
  }

  function visit(element) {
    if (element.matches('script, style, noscript, template, textarea, select, svg, iframe')) {
      skipContent();
      return;
    }
    const style = view.getComputedStyle(element);
    if (style.display === 'none' || style.contentVisibility === 'hidden' || style.opacity === '0') {
      skipContent();
      return;
    }
    const boundary = element.localName === 'br' ||
      (style.display !== 'inline' && style.display !== 'contents' && !style.display.startsWith('ruby'));
    if (boundary) finishRun();
    const editingBoundary = element.hasAttribute('contenteditable');
    if (editingBoundary) skipContent();
    if (element.localName === 'details' && !element.open) {
      const summary = [...element.children].find(child => child.localName === 'summary');
      if (summary) visit(summary);
    } else {
      for (const child of element.childNodes) {
        if (child.nodeType === Node.ELEMENT_NODE) visit(child);
        else if (child.nodeType === Node.TEXT_NODE) {
          if (style.visibility === 'visible') append(child);
          else skipContent();
        }
      }
    }
    if (editingBoundary) skipContent();
    if (boundary) finishRun();
  }

  visit(page.body);
  finishRun();
  return runs;
}

function scanFindRuns(texts, source, flags) {
  const pattern = new RegExp(source, flags);
  const matches = [];
  texts.forEach((text, run) => {
    for (const match of text.matchAll(pattern)) {
      matches.push({ run, index: match.index, value: match[0], captures: match.slice(1), groups: match.groups });
    }
  });
  return matches;
}

function findTextRanges(page, runs, positions) {
  let lastRun = -1;
  let index = 0;
  return positions.map(match => {
    const { text, parts, skipped } = runs[match.run];
    if (match.run !== lastRun) {
      lastRun = match.run;
      index = 0;
    }
    const start = match.index;
    const last = start + match.value.length - 1;
    while (index + 1 < parts.length && start >= parts[index].end) index++;
    const first = parts[index];
    const range = page.createRange();
    if (start === first.end) range.setStart(first.endNode, first.endOffset);
    else range.setStart(first.node, first.offset + start - first.start);
    if (!match.value.length) {
      range.collapse(true);
    } else {
      while (last >= parts[index].end) index++;
      const end = parts[index];
      if (last + 1 === end.end) range.setEnd(end.endNode, end.endOffset);
      else range.setEnd(end.node, end.offset + last - end.start + 1);
    }
    const editable = range.startContainer.parentElement?.isContentEditable &&
      range.endContainer.parentElement?.isContentEditable && !skipped.some(position => position > start && position <= last);
    return { ...match, text, range, editable };
  });
}

function expandFindReplacement(match, replacement) {
  return replacement.replace(/\$(\$|&|[\x60']|[0-9]{1,2}|<[^>]+>)/g, (token, name) => {
    if (name === '$') return '$';
    if (name === '&') return match.value;
    if (name === '\x60') return match.text.slice(0, match.index);
    if (name === "'") return match.text.slice(match.index + match.value.length);
    if (name.startsWith('<')) return match.groups ? match.groups[name.slice(1, -1)] ?? '' : token;
    const number = Number(name);
    if (number >= 1 && number <= match.captures.length) return match.captures[number - 1] ?? '';
    const first = Number(name[0]);
    if (name.length === 2 && first >= 1 && first <= match.captures.length) return (match.captures[first - 1] ?? '') + name[1];
    return token;
  });
}

function revealMatch(range, bar) {
  const target = range.startContainer.parentElement;
  target.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
  const page = target.ownerDocument;
  const view = page.defaultView;
  const scale = Number(view.getComputedStyle(page.documentElement).zoom) || 1;
  const rect = range.getClientRects()[0];
  if (!rect) return;
  const top = rect.top * scale;
  const left = rect.left * scale;
  const frame = view.frameElement.getBoundingClientRect();
  const panel = bar.getBoundingClientRect();
  const inset = frame.left + left < panel.right && frame.left + rect.right * scale > panel.left
    ? Math.max(0, panel.bottom - frame.top + 4)
    : 0;
  view.scrollBy({
    top: top < inset || rect.bottom * scale > view.innerHeight ? top - (inset + view.innerHeight) / 2 : 0,
    left: left < 0 || rect.right * scale > view.innerWidth ? left - view.innerWidth / 2 : 0,
    behavior: 'instant'
  });
}
