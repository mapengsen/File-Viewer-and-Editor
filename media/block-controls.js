'use strict';

function createBlockControls(control, canvas, blockAt, { inside = false, canShow = block => block.isContentEditable, onShow } = {}) {
  let frame;
  let hover;
  let caret;
  let target;
  let hideTimer;
  let queued = false;

  function refresh() {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      target = hover?.isConnected ? hover : caret;
      if (!frame || canvas.inert || !target?.isConnected || !canShow(target)) {
        control.hidden = true;
        return;
      }
      const outer = frame.getBoundingClientRect();
      const inner = target.getBoundingClientRect();
      const view = frame.contentWindow;
      const scale = Number(view.getComputedStyle(target.ownerDocument.documentElement).zoom) || 1;
      const x = inner.left * scale;
      const y = inner.top * scale;
      control.hidden = !inner.height || y < -1 || y >= frame.clientHeight || x >= frame.clientWidth || inner.right * scale <= 0;
      if (control.hidden) return;
      const width = control.offsetWidth;
      const right = Math.min(frame.clientWidth, inner.right * scale);
      if (inside && right - Math.max(0, x) < width + 6) {
        control.hidden = true;
        return;
      }
      const left = inside ? right - width - 5 : Math.max(0, x) - width - 4;
      control.style.left = outer.left + frame.clientLeft + left + 'px';
      control.style.top = outer.top + frame.clientTop + Math.max(0, y) + (inside ? 5 : 0) + 'px';
      onShow?.(target);
    });
  }

  function scheduleHide() {
    if (hideTimer !== undefined) return;
    hideTimer = setTimeout(() => {
      hideTimer = undefined;
      if (control.contains(document.activeElement)) return;
      hover = undefined;
      refresh();
    }, 260);
  }

  function cancelHide() {
    clearTimeout(hideTimer);
    hideTimer = undefined;
  }

  function clearHover() {
    cancelHide();
    hover = undefined;
    refresh();
  }

  function attach(next) {
    cancelHide();
    frame = next;
    hover = caret = target = undefined;
    control.hidden = true;
    if (!next) return;
    const page = next.contentDocument;
    const trackBlock = event => {
      if (next !== frame) return;
      const block = blockAt(event.target);
      if (!block || !canShow(block)) {
        if (hover) scheduleHide();
        return;
      }
      cancelHide();
      if (hover === block) return;
      hover = block;
      refresh();
    };
    page.addEventListener('pointerover', trackBlock);
    page.addEventListener('pointermove', trackBlock);
    page.addEventListener('pointerout', event => {
      if (next === frame && !event.relatedTarget && hover) scheduleHide();
    });
    page.addEventListener('scroll', refresh, true);
  }

  control.addEventListener('pointerenter', cancelHide);
  control.addEventListener('pointerleave', scheduleHide);
  control.addEventListener('focusout', event => {
    if (!control.contains(event.relatedTarget)) scheduleHide();
  });
  control.addEventListener('mousedown', event => event.preventDefault());
  new ResizeObserver(refresh).observe(canvas);

  return {
    attach,
    refresh,
    clearHover,
    get target() { return !control.hidden && target?.isConnected ? target : undefined; },
    setCaret(block) {
      caret = block;
      refresh();
    }
  };
}

function createParagraphInsert(button, canvas, paragraphAt, insertAfter) {
  const controls = createBlockControls(button, canvas, paragraphAt);
  button.addEventListener('click', () => {
    const target = controls.target;
    if (!target) return;
    controls.clearHover();
    insertAfter(target);
  });
  return controls;
}
