'use strict';

// Keep browser selection and IME behavior while mapping edits back to DrawingML text.
function createInlineEditor(canvas, actions) {
  const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
  const selector = '[data-inline-editor]';
  let remembered;
  let composition;
  let nativeEdit;

  function hostOf(node) {
    const host = (node?.nodeType === Node.ELEMENT_NODE ? node : node?.parentElement)?.closest(selector);
    return host && canvas.contains(host) ? host : undefined;
  }

  function spans(host) {
    return [...host.querySelectorAll('[data-text-key]')];
  }

  function point(host, elements, node, offset, forward) {
    if (!host.contains(node)) return undefined;
    const containing = elements.findIndex(span => span.contains(node));
    if (containing !== -1) {
      const prefix = document.createRange();
      prefix.selectNodeContents(elements[containing]);
      prefix.setEnd(node, offset);
      return { index: containing, offset: prefix.toString().length };
    }
    for (const [index, span] of elements.entries()) {
      const bounds = document.createRange();
      bounds.selectNodeContents(span);
      if (bounds.comparePoint(node, offset) <= 0) {
        return forward || index === 0
          ? { index, offset: 0 }
          : { index: index - 1, offset: elements[index - 1].textContent.length };
      }
    }
    const index = elements.length - 1;
    return { index, offset: elements[index].textContent.length };
  }

  function read(host, range) {
    if (!host || !range) return undefined;
    const elements = spans(host);
    if (!elements.length) return undefined;
    const collapsed = range.startContainer === range.endContainer && range.startOffset === range.endOffset;
    const start = point(host, elements, range.startContainer, range.startOffset, true);
    const end = collapsed ? start : point(host, elements, range.endContainer, range.endOffset, false);
    if (!start || !end) return undefined;
    const keys = elements.map(span => span.dataset.textKey);
    return {
      host,
      start: { key: keys[start.index], offset: start.offset },
      end: { key: keys[end.index], offset: end.offset },
      keys: keys.slice(start.index, end.index + 1)
    };
  }

  function live(host = hostOf(document.activeElement), range) {
    const selection = document.getSelection();
    return read(host, range || (selection.rangeCount ? selection.getRangeAt(0) : undefined));
  }

  function restore(saved, focus = false) {
    if (!saved?.host.isConnected) return;
    const { host } = saved;
    if (focus) host.focus({ preventScroll: true });
    if (document.activeElement !== host) return;
    const elements = spans(host);
    const endpoint = ({ key, offset }) => {
      const span = elements.find(item => item.dataset.textKey === key);
      if (!span) return undefined;
      const text = span.firstChild;
      return text?.nodeType === Node.TEXT_NODE ? [text, Math.min(offset, text.length)] : [span, 0];
    };
    const start = endpoint(saved.start);
    const end = endpoint(saved.end);
    if (!start || !end) return;
    const range = document.createRange();
    range.setStart(...start);
    range.setEnd(...end);
    const selection = document.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    remembered = live(host);
  }

  function notify(host = hostOf(document.activeElement)) {
    if (!host || composition) return;
    const selection = live(host);
    if (selection) remembered = selection;
    actions.select(host, selection?.keys || []);
  }

  const characterStyleProps = ['font', 'family', 'bold', 'italic', 'underline', 'strike', 'baseline', 'color', 'highlight'];

  function normalizeHexColor(value, ignoreWhite = false) {
    if (!value) return undefined;
    const text = String(value).trim().toLowerCase();
    if (!text || text === 'transparent' || text === 'inherit' || text === 'initial' || text === 'unset' || text === 'currentcolor') return undefined;
    if (/^#[\da-f]{6}$/i.test(text)) {
      return ignoreWhite && text === '#ffffff' ? undefined : text;
    }
    if (/^#[\da-f]{3}$/i.test(text)) {
      const hex = '#' + text[1] + text[1] + text[2] + text[2] + text[3] + text[3];
      return ignoreWhite && hex === '#ffffff' ? undefined : hex;
    }
    const rgb = /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})(?:\s*,\s*([\d.]+))?\s*\)$/i.exec(text);
    if (rgb) {
      if (rgb[4] !== undefined && Number(rgb[4]) === 0) return undefined;
      const hex = '#' + [rgb[1], rgb[2], rgb[3]]
        .map(part => Math.max(0, Math.min(255, Number(part))).toString(16).padStart(2, '0'))
        .join('');
      return ignoreWhite && hex === '#ffffff' ? undefined : hex;
    }
    return undefined;
  }

  function pickCharacterStyle(style) {
    if (!style || typeof style !== 'object') return undefined;
    const picked = {};
    for (const prop of characterStyleProps) {
      if (style[prop] !== undefined) picked[prop] = style[prop];
    }
    return Object.keys(picked).length ? picked : undefined;
  }

  function styleToInlineCss(style) {
    if (!style) return '';
    const parts = [];
    if (style.family) parts.push('font-family:' + style.family);
    if (style.font) parts.push('font-size:' + style.font + 'pt');
    if (style.bold) parts.push('font-weight:700');
    if (style.italic) parts.push('font-style:italic');
    const dec = [style.underline && 'underline', style.strike && 'line-through'].filter(Boolean).join(' ');
    if (dec) parts.push('text-decoration-line:' + dec);
    if (style.baseline === 'super' || style.baseline === 'sub') parts.push('vertical-align:' + style.baseline);
    if (style.color) parts.push('color:' + style.color);
    if (style.highlight) parts.push('background-color:' + style.highlight);
    return parts.join(';');
  }

  function escapeHtml(value) {
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  let lastCutPlainText = null;

  function buildClipboardPayload(range, isCut = false) {
    if (!range || !range.keys.length) return undefined;
    const { host, start, end } = range;
    const elements = spans(host);
    const slices = [];
    let prevParagraph = null;
    for (const key of range.keys) {
      const full = actions.value(key);
      const from = key === start.key ? start.offset : 0;
      const to = key === end.key ? end.offset : full.length;
      const piece = full.slice(from, to);
      const span = elements.find(item => item.dataset.textKey === key);
      const paragraph = span?.closest('.paragraph') || null;
      const lineBreak = prevParagraph && paragraph && prevParagraph !== paragraph;
      if (paragraph) prevParagraph = paragraph;
      const style = pickCharacterStyle(actions.style?.(key));
      slices.push({ text: piece, style, lineBreak });
    }
    const plain = slices.map(item => (item.lineBreak ? '\n' : '') + item.text).join('');
    if (!plain) return undefined;
    const primaryStyle = (slices.find(item => item.text.trim() && item.style) || slices.find(item => item.style))?.style;
    const htmlBody = slices.map(item => {
      const prefix = item.lineBreak ? '<br>' : '';
      const body = escapeHtml(item.text).replace(/\n/g, '<br>');
      const css = styleToInlineCss(item.style);
      return prefix + (css ? '<span style="' + escapeHtml(css) + '">' + body + '</span>' : body);
    }).join('');
    const styleAttr = primaryStyle ? ' data-pptx-style="' + escapeHtml(JSON.stringify(primaryStyle)) + '"' : '';
    const cutAttr = isCut ? ' data-file-editor-cut="1"' : '';
    const html = '<div data-vscode-file-editor-copy=""' + cutAttr + styleAttr + '>' + htmlBody + '</div>';
    return { text: plain, html };
  }

  function parsePastedStyle(html) {
    if (!html || !html.trim()) return undefined;
    const template = document.createElement('template');
    template.innerHTML = html;
    const pptxNode = template.content.querySelector('[data-pptx-style]');
    if (pptxNode) {
      try {
        return pickCharacterStyle(JSON.parse(pptxNode.getAttribute('data-pptx-style')));
      } catch {
        // Fall through to generic CSS extraction.
      }
    }
    const walker = document.createTreeWalker(template.content, NodeFilter.SHOW_TEXT);
    let textNode;
    while (walker.nextNode()) {
      if (walker.currentNode.data.trim()) {
        textNode = walker.currentNode;
        break;
      }
    }
    if (!textNode) return undefined;
    const extracted = {};
    for (let el = textNode.parentElement; el; el = el.parentElement) {
      if (el.hasAttribute('data-vscode-file-editor-copy')) continue;
      if (!extracted.color) {
        const c = normalizeHexColor(el.style?.color) || (el.tagName === 'FONT' && normalizeHexColor(el.getAttribute('color')));
        if (c) extracted.color = c;
      }
      if (!extracted.highlight) {
        const bg = normalizeHexColor(el.style?.backgroundColor, true);
        if (bg) extracted.highlight = bg;
      }
      if (extracted.bold === undefined) {
        if (el.tagName === 'STRONG' || el.tagName === 'B' || el.style?.fontWeight === 'bold' || Number(el.style?.fontWeight) >= 600) {
          extracted.bold = true;
        }
      }
      if (extracted.italic === undefined) {
        if (el.tagName === 'EM' || el.tagName === 'I' || el.style?.fontStyle === 'italic') {
          extracted.italic = true;
        }
      }
      const dec = (el.style?.textDecorationLine || el.style?.textDecoration || '').toLowerCase();
      if (extracted.underline === undefined && (el.tagName === 'U' || dec.includes('underline'))) {
        extracted.underline = true;
      }
      if (extracted.strike === undefined && (el.tagName === 'S' || el.tagName === 'DEL' || el.tagName === 'STRIKE' || dec.includes('line-through'))) {
        extracted.strike = true;
      }
    }
    return Object.keys(extracted).length ? extracted : undefined;
  }

  function replace(range, raw, pastedStyle) {
    if (!range || !range.keys.length) return false;
    const { host, start, end } = range;
    const text = raw.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\ud800-\udfff\ufffe\uffff]/gu, '');
    const startValue = actions.value(start.key);
    const replacesEntireTarget = start.offset === 0 && (start.key !== end.key || end.offset === startValue.length);
    const edits = range.keys.map(key => {
      const value = actions.value(key);
      if (key === start.key) {
        const suffix = start.key === end.key ? value.slice(end.offset) : '';
        return { key, value: value.slice(0, start.offset) + text + suffix };
      }
      return { key, value: key === end.key ? value.slice(end.offset) : '' };
    });
    const caret = { key: start.key, offset: start.offset + text.length };
    const next = { host, start: caret, end: caret };
    if (edits.some(edit => edit.value.length > 100000)) {
      actions.error('This text field is limited to 100,000 characters.');
      actions.repaint(host, range);
      return false;
    }
    let styles;
    if (pastedStyle && text) {
      const filtered = {};
      for (const prop of characterStyleProps) {
        const value = pastedStyle[prop];
        if (value === undefined) continue;
        if (!replacesEntireTarget && typeof value === 'boolean' && !value) continue;
        if (!replacesEntireTarget && prop === 'baseline' && value === 'normal') continue;
        filtered[prop] = value;
      }
      if (Object.keys(filtered).length) styles = [{ key: start.key, style: filtered }];
    }
    actions.edit(host, edits, next, styles);
    notify(host);
    return true;
  }

  function expandDelete(range, backward) {
    if (range.start.key !== range.end.key || range.start.offset !== range.end.offset) return range;
    const value = actions.value(range.start.key);
    const offset = range.start.offset;
    if (!value || (backward ? offset === 0 : offset >= value.length)) return range;
    const segment = segmenter.segment(value).containing(backward ? offset - 1 : offset);
    return {
      ...range,
      start: { ...range.start, offset: segment.index },
      end: { ...range.end, offset: segment.index + segment.segment.length }
    };
  }

  const formatTypes = { formatBold: 'bold', formatItalic: 'italic', formatUnderline: 'underline', formatStrikeThrough: 'strike' };
  document.addEventListener('selectionchange', () => notify());
  canvas.addEventListener('focusin', event => notify(hostOf(event.target)));
  canvas.addEventListener('click', event => {
    const host = hostOf(event.target);
    if (host) notify(host);
    else actions.deselect();
  });

  canvas.addEventListener('beforeinput', event => {
    const host = hostOf(event.target);
    if (!host || composition || event.isComposing) return;
    const type = event.inputType;
    if (type === 'historyUndo' || type === 'historyRedo') {
      event.preventDefault();
      actions.history(type === 'historyUndo' ? 'undo' : 'redo');
      return;
    }
    if (formatTypes[type]) {
      event.preventDefault();
      actions.mark(formatTypes[type]);
      return;
    }
    let range = live(host, event.getTargetRanges()[0]) || live(host);
    if (range && ['deleteContentBackward', 'deleteContentForward'].includes(type)) {
      range = expandDelete(range, type === 'deleteContentBackward');
    }
    const text = type === 'insertParagraph' || type === 'insertLineBreak' ? '\n' :
      type.startsWith('delete') ? '' : event.data ?? event.dataTransfer?.getData('text/plain');
    if (event.cancelable) {
      event.preventDefault();
      if (typeof text === 'string') replace(range, text);
    } else {
      nativeEdit = { host, range, text };
    }
  });

  canvas.addEventListener('input', event => {
    const host = hostOf(event.target);
    if (!host || composition || event.isComposing) return;
    const pending = nativeEdit;
    nativeEdit = undefined;
    if (pending?.host === host && typeof pending.text === 'string') replace(pending.range, pending.text);
    else actions.repaint(host, remembered);
  });

  function handleCopyOrCut(event, isCut) {
    const host = hostOf(event.target);
    if (!host || !event.clipboardData) return;
    const range = live(host);
    if (!range || (range.start.key === range.end.key && range.start.offset === range.end.offset)) return;
    const payload = buildClipboardPayload(range, isCut);
    if (!payload) return;
    lastCutPlainText = isCut ? payload.text : null;
    event.clipboardData.setData('text/plain', payload.text);
    event.clipboardData.setData('text/html', payload.html);
    event.preventDefault();
    if (isCut) replace(range, '');
  }

  canvas.addEventListener('copy', event => handleCopyOrCut(event, false));
  canvas.addEventListener('cut', event => handleCopyOrCut(event, true));

  canvas.addEventListener('paste', event => {
    const host = hostOf(event.target);
    if (!host || !event.clipboardData) return;
    event.preventDefault();
    const text = event.clipboardData.getData('text/plain');
    if (!text) return;
    const html = event.clipboardData.getData('text/html');
    const isFromCut = html.includes('data-file-editor-cut') || (lastCutPlainText !== null && text === lastCutPlainText);
    const pasteMode = window.fileEditorGetPasteFormat?.() || 'moderate';
    const style = (isFromCut || pasteMode === 'withFormat') ? parsePastedStyle(html) : undefined;
    replace(live(host), text, style);
  });
  canvas.addEventListener('drop', event => {
    if (hostOf(event.target)) event.preventDefault();
  });

  canvas.addEventListener('compositionstart', event => {
    const host = hostOf(event.target);
    if (host) composition = { host, range: live(host) };
  });
  canvas.addEventListener('compositionend', event => {
    const session = composition;
    composition = undefined;
    if (!session) return;
    if (!event.data || !replace(session.range, event.data)) actions.repaint(session.host, session.range);
  });

  canvas.addEventListener('keydown', event => {
    const host = hostOf(event.target);
    if (!host || event.isComposing || composition) return;
    if (event.key === 'Enter' && !event.ctrlKey && !event.metaKey) {
      event.preventDefault();
      replace(live(host), '\n');
      return;
    }
    const matches = window.fileEditorMatchesShortcut;
    const mark = [['bold', 'mod+b'], ['italic', 'mod+i'], ['underline', 'mod+u']]
      .find(([action, fallback]) => matches(event, action, fallback))?.[0];
    const history = matches(event, 'redo', ['mod+y', 'mod+shift+z']) ? 'redo' :
      matches(event, 'undo', 'mod+z') ? 'undo' : undefined;
    if (mark || history) {
      event.preventDefault();
      event.stopPropagation();
      if (mark) actions.mark(mark);
      else actions.history(history);
    }
  });

  return {
    current: () => live(),
    remembered: () => remembered,
    composing: () => composition?.host,
    restore,
    clear() { remembered = composition = nativeEdit = undefined; }
  };
}
