import { matchesShortcut, shortcutLabel } from './shortcuts.mjs';

const action = 'fileEditorToggleLineMark';
const defaultKey = 'f9';

export const lineMarkIcon = '<svg viewBox="0 0 20 20" width="17" height="17" aria-hidden="true">' +
  '<path d="M5 3.5A1.5 1.5 0 0 1 6.5 2h7A1.5 1.5 0 0 1 15 3.5V18l-5-3.6L5 18Z" fill="#ffce39" stroke="#946200" stroke-width="1.35" stroke-linejoin="round"/>' +
  '</svg>';

export function isLineMarkShortcut(event) {
  return matchesShortcut(event, 'markLine', defaultKey);
}

export function onLineMarkRequest(toggle, signal) {
  document.addEventListener(action, toggle, { signal });
  return () => document.removeEventListener(action, toggle);
}

export function lineMarkLabel(language) {
  const zh = language?.toLowerCase().startsWith('zh');
  const label = zh ? '标记 / 取消行标记' : 'Toggle line mark';
  const keys = shortcutLabel('markLine', defaultKey);
  return label + ' (' + (keys || (zh ? '未设置快捷键' : 'No shortcut')) + ')';
}

function updateLabel(button) {
  const label = lineMarkLabel(button.dataset.lineMarkButton);
  button.setAttribute('aria-label', label);
  // Vditor already uses aria-label for its own hover tooltip.
  if (!button.classList.contains('vditor-tooltipped')) button.title = label;
}

export function setupLineMarkButton(button, language) {
  button.addEventListener('click', requestMark);
  if (!button.firstElementChild) button.innerHTML = lineMarkIcon;
  return bindLineMarkTooltip(button, language);
}

export function bindLineMarkTooltip(button, language) {
  button.type = 'button';
  button.dataset.lineMarkButton = language || 'en';
  updateLabel(button);
  // Keep the editor selection, including when it lives in a child frame.
  button.addEventListener('mousedown', preserveSelection);
  return button;
}

function preserveSelection(event) {
  event.preventDefault();
}

export function requestMark() {
  document.dispatchEvent(new Event(action));
}

if (typeof window !== 'undefined') {
  window.addEventListener('message', event => {
    if (event.data?.type === 'fileEditorShortcutSettings') {
      document.querySelectorAll('[data-line-mark-button]').forEach(updateLabel);
    }
  });
}
