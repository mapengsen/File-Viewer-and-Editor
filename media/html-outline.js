'use strict';

function createHeadingOutline(panel, toggle, divider, depth, saveDepth, focusHeading) {
  const workspace = panel.parentElement;
  const list = panel.querySelector('#outline-entries');
  const scroller = list.parentElement;
  const empty = panel.querySelector('#outline-empty');
  const depthCaption = depth.parentElement.querySelector('.outline-depth-caption');
  const headingSelector = 'h1, h2, h3, h4, h5, h6';
  const collapsed = new WeakSet();
  let body;
  let entries = [];
  let location;
  let activeButton;
  let pendingFrame;
  let drag;

  function widthLimits() {
    const max = Math.floor(workspace.clientWidth * 0.65);
    return { min: Math.min(116, max), max };
  }

  function outlineWidth() {
    return Math.round(panel.getBoundingClientRect().width);
  }

  function updateDivider() {
    if (panel.hidden) return;
    const { min, max } = widthLimits();
    divider.setAttribute('aria-valuemin', String(min));
    divider.setAttribute('aria-valuemax', String(max));
    divider.setAttribute('aria-valuenow', String(outlineWidth()));
  }

  function resizeOutline(width) {
    const { min, max } = widthLimits();
    panel.style.setProperty('--outline-width', Math.max(min, Math.min(max, width)) + 'px');
    updateDivider();
  }

  function stopResize() {
    if (!drag) return;
    const { pointer } = drag;
    drag = undefined;
    workspace.classList.remove('resizing-outline');
    if (divider.hasPointerCapture(pointer)) divider.releasePointerCapture(pointer);
  }

  divider.addEventListener('pointerdown', event => {
    if (event.button !== 0 || drag) return;
    event.preventDefault();
    divider.focus({ preventScroll: true });
    divider.setPointerCapture(event.pointerId);
    drag = { pointer: event.pointerId, start: event.clientX, width: outlineWidth() };
    workspace.classList.add('resizing-outline');
  });
  divider.addEventListener('pointermove', event => {
    if (drag?.pointer === event.pointerId) resizeOutline(drag.width + event.clientX - drag.start);
  });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    divider.addEventListener(type, event => {
      if (drag?.pointer === event.pointerId) stopResize();
    });
  }
  divider.addEventListener('keydown', event => {
    const { min, max } = widthLimits();
    const width = outlineWidth();
    const targets = { ArrowLeft: width - 16, ArrowRight: width + 16, Home: min, End: max };
    if (!Object.hasOwn(targets, event.key)) return;
    event.preventDefault();
    resizeOutline(targets[event.key]);
  });
  new ResizeObserver(updateDivider).observe(workspace);

  function updateDepthCaption() {
    depthCaption.textContent = depth.selectedIndex === 0 ? 'All' : depth.selectedOptions[0].textContent;
  }
  updateDepthCaption();
  depth.addEventListener('change', () => {
    updateDepthCaption();
    refresh();
    saveDepth(Number(depth.value));
  });

  toggle.addEventListener('click', () => {
    stopResize();
    panel.hidden = !panel.hidden;
    divider.hidden = panel.hidden;
    const label = (panel.hidden ? 'Show' : 'Hide') + ' document outline';
    toggle.setAttribute('aria-expanded', String(!panel.hidden));
    toggle.setAttribute('aria-label', label);
    toggle.title = label;
    updateDivider();
    revealCurrentButton();
  });

  function revealCurrentButton() {
    if (!activeButton || panel.hidden) return;
    const row = activeButton.getBoundingClientRect();
    const viewport = scroller.getBoundingClientRect();
    if (row.top < viewport.top) scroller.scrollTop += row.top - viewport.top;
    else if (row.bottom > viewport.bottom) scroller.scrollTop += row.bottom - viewport.bottom;
  }

  function updateCurrent(reveal = false) {
    let heading;
    if (location && body?.contains(location.startContainer)) {
      // Headings are in document order. Find the last one at or before this node.
      let start = 0;
      let end = entries.length;
      while (start < end) {
        const middle = Math.floor((start + end) / 2);
        const element = entries[middle].element;
        if (!body.contains(element)) return;
        if (location.comparePoint(element, 0) <= 0) start = middle + 1;
        else end = middle;
      }
      heading = entries[start - 1];
      for (let parent = heading?.parent; parent; parent = parent.parent) {
        if (!collapsed.has(parent.element)) continue;
        if (reveal) parent.setExpanded(true);
        else heading = parent;
      }
    }
    const link = heading?.link;
    if (link !== activeButton) {
      activeButton?.removeAttribute('aria-current');
      activeButton = link;
      link?.setAttribute('aria-current', 'location');
      revealCurrentButton();
    } else if (reveal) {
      revealCurrentButton();
    }
  }

  function setLocation(range, reveal = false) {
    if (!reveal && range.startContainer === location?.startContainer && range.startOffset === location.startOffset) return;
    location = range;
    updateCurrent(reveal);
  }

  function refresh() {
    const maxLevel = Number(depth.value);
    const headings = [...(body?.querySelectorAll(headingSelector) || [])].flatMap(element => {
      const level = Number(element.localName[1]);
      const label = element.textContent.replace(/\s+/g, ' ').trim();
      return level <= maxLevel && label && !element.closest('[hidden], [aria-hidden="true"]')
        ? [{ element, label, level, children: [] }]
        : [];
    });
    if (headings.length === entries.length && headings.every(({ element, label }, index) =>
      element === entries[index].element && label === entries[index].label)) {
      updateCurrent();
      return;
    }

    entries = headings;
    const roots = [];
    const parents = [];
    for (const heading of headings) {
      while (parents.length && parents.at(-1).level >= heading.level) parents.pop();
      heading.parent = parents.at(-1);
      (heading.parent?.children || roots).push(heading);
      parents.push(heading);
    }
    list.replaceChildren(...roots.map(renderHeading));
    empty.hidden = Boolean(headings.length);
    updateCurrent();
  }

  function renderHeading(heading) {
    const { element, label, children } = heading;
    const item = document.createElement('li');
    const row = document.createElement('div');
    row.className = 'outline-row';
    item.append(row);

    if (children.length) {
      const sublist = document.createElement('ul');
      sublist.className = 'outline-list';
      sublist.append(...children.map(renderHeading));
      item.append(sublist);
      const expand = document.createElement('button');
      expand.type = 'button';
      expand.className = 'outline-expander';
      row.append(expand);
      function setExpanded(expanded) {
        if (expanded) collapsed.delete(element);
        else collapsed.add(element);
        sublist.hidden = !expanded;
        expand.setAttribute('aria-expanded', String(expanded));
        expand.setAttribute('aria-label', (expanded ? 'Collapse ' : 'Expand ') + label);
      }
      heading.setExpanded = setExpanded;
      setExpanded(!collapsed.has(element));
      expand.addEventListener('click', () => {
        setExpanded(sublist.hidden);
        updateCurrent();
      });
    }

    const link = document.createElement('button');
    link.type = 'button';
    link.className = 'outline-link';
    link.textContent = link.title = label;
    heading.link = link;
    link.addEventListener('click', () => {
      const range = element.ownerDocument.createRange();
      range.setStart(element, 0);
      range.collapse(true);
      setLocation(range, true);
      focusHeading(element);
      element.scrollIntoView({ block: 'start', inline: 'nearest' });
    });
    row.append(link);
    return item;
  }

  const observer = new MutationObserver(() => {
    if (pendingFrame !== undefined) return;
    pendingFrame = requestAnimationFrame(() => {
      pendingFrame = undefined;
      refresh();
    });
  });

  function attach(nextBody) {
    observer.disconnect();
    body = nextBody;
    location = undefined;
    if (body) observer.observe(body, {
      subtree: true, childList: true, characterData: true, attributes: true,
      attributeFilter: ['hidden', 'aria-hidden']
    });
    refresh();
  }

  return { attach, setLocation };
}
