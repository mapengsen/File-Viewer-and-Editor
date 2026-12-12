import { matchesShortcut } from '../integrations/office-viewer/resource/shortcuts.mjs';

export function bindFileFind({ find, reveal, clear = () => {} }) {
  const panel = document.createElement('section');
  panel.className = 'file-find';
  panel.hidden = true;
  panel.setAttribute('role', 'search');
  panel.innerHTML = [
    '<input type="search" aria-label="Find in file" placeholder="Find in file…" autocomplete="off">',
    '<output aria-live="polite"></output>',
    '<button type="button" aria-label="Previous match" title="Previous match (Shift+Enter)">↑</button>',
    '<button type="button" aria-label="Next match" title="Next match (Enter)">↓</button>',
    '<button type="button" aria-label="Close search" title="Close search (Esc)">×</button>'
  ].join('');
  const [input, count, previous, next, close] = panel.children;
  document.body.append(panel);

  const events = new AbortController();
  const options = { signal: events.signal };
  let search;
  let debounce;
  let matches = [];
  let current = -1;
  let lastFocus;

  function showMatch() {
    previous.disabled = next.disabled = !matches.length;
    count.textContent = matches.length ? `${current + 1} / ${matches.length}` : input.value.trim() ? 'No matches' : '';
    if (matches.length) reveal(matches[current]);
    else clear();
  }

  function move(direction) {
    if (!matches.length) return;
    current = (current + direction + matches.length) % matches.length;
    showMatch();
  }

  async function update() {
    search?.abort();
    const request = new AbortController();
    search = request;
    const query = input.value.trim();
    matches = [];
    previous.disabled = next.disabled = true;
    if (query) count.textContent = 'Searching…';
    try {
      const results = query ? await find(query, request.signal) : [];
      if (request.signal.aborted) return;
      matches = results;
      current = matches.length ? 0 : -1;
      showMatch();
    } catch {
      if (request.signal.aborted) return;
      count.textContent = 'Search unavailable';
      clear();
    }
  }

  function hide() {
    panel.hidden = true;
    window.clearTimeout(debounce);
    debounce = undefined;
    search?.abort();
    clear();
    if (lastFocus instanceof HTMLElement) lastFocus.focus({ preventScroll: true });
  }

  document.addEventListener('keydown', event => {
    if (matchesShortcut(event, 'find', 'mod+f')) {
      event.preventDefault();
      event.stopPropagation();
      if (panel.hidden) {
        lastFocus = document.activeElement;
        panel.hidden = false;
        void update();
      }
      input.focus();
      input.select();
    } else if (!panel.hidden && event.key === 'Escape' && !event.isComposing) {
      event.preventDefault();
      event.stopPropagation();
      hide();
    }
  }, { ...options, capture: true });

  input.addEventListener('input', () => {
    search?.abort();
    matches = [];
    previous.disabled = next.disabled = true;
    window.clearTimeout(debounce);
    debounce = window.setTimeout(() => {
      debounce = undefined;
      void update();
    }, 180);
  }, options);
  input.addEventListener('keydown', event => {
    if (event.key !== 'Enter' || event.isComposing) return;
    event.preventDefault();
    event.stopPropagation();
    if (debounce !== undefined) {
      window.clearTimeout(debounce);
      debounce = undefined;
      void update();
    } else move(event.shiftKey ? -1 : 1);
  }, options);
  previous.addEventListener('click', () => move(-1), options);
  next.addEventListener('click', () => move(1), options);
  close.addEventListener('click', hide, options);

  return () => {
    window.clearTimeout(debounce);
    search?.abort();
    events.abort();
    clear();
    panel.remove();
  };
}
