/* global readTableGrid */
'use strict';

function createTableControls(canvas, handle, menu, canEdit, applyEdit) {
  let frame;
  let cell;
  let menuCell;
  let frameRequest;
  const sections = [
    ['行', 'row', [['在上方插入一行', 'before'], ['在下方插入一行', 'after'], ['删除行', 'delete']]],
    ['列', 'column', [['在左侧插入一列', 'before'], ['在右侧插入一列', 'after'], ['删除列', 'delete']]]
  ];
  const alignments = [['居左', 'left'], ['居中', 'center'], ['居右', 'right']];
  for (const [label, axis, actions] of sections) {
    const section = document.createElement('div');
    section.className = 'table-menu-section';
    section.setAttribute('role', 'group');
    section.setAttribute('aria-label', label);
    const title = document.createElement('strong');
    title.textContent = label;
    section.append(title);
    for (const [caption, action] of actions) {
      section.append(menuButton(caption, axis + '-' + action));
    }
    const alignment = document.createElement('div');
    alignment.className = 'table-menu-alignment';
    for (const [caption, position] of alignments) {
      const item = menuButton(caption, axis + '-align');
      item.dataset.alignment = position;
      item.setAttribute('aria-label', '整' + label + caption + '对齐');
      alignment.append(item);
    }
    section.append(alignment);
    menu.append(section);
  }

  function menuButton(label, action) {
    const item = document.createElement('button');
    item.type = 'button';
    item.textContent = label;
    item.dataset.tableAction = action;
    return item;
  }

  function cellRect(target) {
    const origin = frame.getBoundingClientRect();
    const rect = target.getBoundingClientRect();
    const view = frame.contentWindow;
    const scale = Number(view.getComputedStyle(target.ownerDocument.documentElement).zoom) || 1;
    const left = origin.left + frame.clientLeft;
    const top = origin.top + frame.clientTop;
    const right = left + frame.clientWidth;
    const bottom = top + frame.clientHeight;
    return {
      left: Math.max(left, left + rect.left * scale), top: Math.max(top, top + rect.top * scale),
      right: Math.min(right, left + rect.right * scale), bottom: Math.min(bottom, top + rect.bottom * scale)
    };
  }

  function refresh() {
    if (frameRequest !== undefined) return;
    frameRequest = requestAnimationFrame(() => {
      frameRequest = undefined;
      if (!frame || !canEdit() || !cell?.isConnected || !cell.isContentEditable) {
        handle.hidden = true;
        return;
      }
      const rect = cellRect(cell);
      handle.hidden = rect.right - rect.left < 25 || rect.bottom - rect.top < 12;
      if (handle.hidden) return;
      handle.style.left = rect.right - handle.offsetWidth - 3 + 'px';
      handle.style.top = rect.top + 2 + 'px';
    });
  }

  function close() {
    menu.hidden = true;
    menuCell = undefined;
    handle.setAttribute('aria-expanded', 'false');
  }

  function open(target, x, y) {
    const table = target?.closest('table');
    if (!canEdit() || !target?.isContentEditable || !table) return false;
    const grid = readTableGrid(table);
    if (!grid?.origins.has(target)) return false;
    menuCell = target;
    menu.querySelector('[data-table-action="row-delete"]').disabled = grid.rows.length <= 1;
    menu.querySelector('[data-table-action="column-delete"]').disabled = grid.width <= 1;
    menu.hidden = false;
    menu.style.left = Math.max(6, Math.min(x, window.innerWidth - menu.offsetWidth - 6)) + 'px';
    menu.style.top = Math.max(6, Math.min(y, window.innerHeight - menu.offsetHeight - 6)) + 'px';
    handle.setAttribute('aria-expanded', 'true');
    menu.querySelector('button').focus({ preventScroll: true });
    return true;
  }

  function reset() {
    cell = undefined;
    close();
    handle.hidden = true;
  }

  function attach(next) {
    frame = next;
    reset();
    if (!next) return;
    const page = next.contentDocument;
    page.addEventListener('contextmenu', event => {
      if (frame !== next) return;
      const target = event.target.closest?.('td, th');
      const origin = frame.getBoundingClientRect();
      if (open(target, origin.left + frame.clientLeft + event.clientX, origin.top + frame.clientTop + event.clientY)) {
        event.preventDefault();
      }
    });
    page.addEventListener('pointerdown', close);
    page.addEventListener('scroll', () => {
      close();
      refresh();
    }, true);
  }

  handle.addEventListener('mousedown', event => event.preventDefault());
  handle.addEventListener('click', () => {
    if (!menu.hidden) {
      close();
      return;
    }
    const rect = handle.getBoundingClientRect();
    open(cell, rect.left, rect.bottom + 4);
  });
  menu.addEventListener('click', event => {
    const item = event.target.closest('button[data-table-action]');
    if (!item || item.disabled || !menuCell) return;
    const target = menuCell;
    close();
    applyEdit(target, item.dataset.tableAction, item.dataset.alignment);
  });
  menu.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    close();
    if (!handle.hidden) handle.focus();
  });
  document.addEventListener('pointerdown', event => {
    if (!handle.contains(event.target) && !menu.contains(event.target)) close();
  });
  new ResizeObserver(refresh).observe(canvas);
  return {
    attach,
    reset,
    refresh,
    setCell(target) {
      if (target === cell) return;
      cell = target;
      refresh();
    }
  };
}
