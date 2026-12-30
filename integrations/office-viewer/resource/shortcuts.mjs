const messageType = 'fileEditorShortcutSettings';
const mac = typeof navigator !== 'undefined' && navigator.userAgent.includes('Mac OS');
const modifiers = new Set(['ctrl', 'alt', 'shift', 'cmd', 'mod']);
const punctuation = {
  backquote: '`', backslash: '\\', bracketleft: '[', bracketright: ']', comma: ',',
  equal: '=', minus: '-', period: '.', quote: "'", semicolon: ';', slash: '/', space: 'space',
};
const aliases = { control: 'ctrl', option: 'alt', meta: 'cmd', command: 'cmd', esc: 'escape', spacebar: 'space', plus: '+' };
let overrides = {};
let pasteFormatMode = 'moderate';

if (typeof window !== 'undefined') {
  window.addEventListener('message', ({ data }) => {
    if (data?.type !== messageType) return;
    if (data.content && typeof data.content === 'object') overrides = data.content;
    if (data.pasteFormat === 'withFormat' || data.pasteFormat === 'plainText' || data.pasteFormat === 'moderate') {
      pasteFormatMode = data.pasteFormat;
    }
    document.documentElement.toggleAttribute('data-file-editor-notifications', data.notifications === true);
  });
}

export function getPasteFormat() {
  return pasteFormatMode;
}

export function hasShortcutOverride(action) {
  return Object.hasOwn(overrides, action);
}

function matchesKey(event, binding) {
  if (typeof binding !== 'string' || !binding.trim()) return false;
  const parts = binding.toLowerCase().split('+').map(part => aliases[part.trim()] || part.trim());
  const key = parts.pop();
  if (!key || parts.some(part => !modifiers.has(part))) return false;
  const has = name => parts.includes(name);
  if (event.ctrlKey !== (has('ctrl') || (!mac && has('mod'))) ||
      event.metaKey !== (has('cmd') || (mac && has('mod'))) ||
      event.altKey !== has('alt') || event.shiftKey !== has('shift')) return false;

  const value = event.key === ' ' ? 'space' : event.key?.toLowerCase();
  const code = event.code?.toLowerCase() || '';
  const physicalKey = punctuation[code] || code.replace(/^(key|digit|numpad)/, '');
  return value === key || physicalKey === key;
}

function shortcutBindings(action, fallback) {
  const value = hasShortcutOverride(action) ? overrides[action] : fallback;
  return Array.isArray(value) ? value : [value];
}

export function shortcutLabel(action, fallback = '') {
  const labels = { mod: mac ? 'Cmd' : 'Ctrl', ctrl: 'Ctrl', cmd: 'Cmd', alt: 'Alt', shift: 'Shift' };
  return shortcutBindings(action, fallback)
    .filter(binding => typeof binding === 'string' && binding.trim())
    .map(binding => binding.toLowerCase().split('+').map(part => {
      const key = aliases[part.trim()] || part.trim();
      return labels[key] || key.toUpperCase();
    }).join('+')).join(' / ');
}

export function matchesShortcut(event, action, fallback = '') {
  if (event.isComposing || event.getModifierState?.('AltGraph')) return false;
  return shortcutBindings(action, fallback).some(binding => matchesKey(event, binding));
}

export function headingLevelForShortcut(event, modifier = 'ctrl+alt') {
  for (let level = 1; level <= 6; level++) {
    if (matchesShortcut(event, 'heading' + level, modifier + '+' + level)) return level;
  }
  return 0;
}

if (typeof window !== 'undefined') {
  window.fileEditorMatchesShortcut = matchesShortcut;
  window.fileEditorGetPasteFormat = getPasteFormat;
}
