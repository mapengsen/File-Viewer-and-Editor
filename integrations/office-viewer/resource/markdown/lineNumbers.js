const LINE_NUMBERS_ICON = [
    '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" fill="none">',
    '<path d="M2.2 2.4h1.1v2.8M2.1 5.2h1.9" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"/>',
    '<path d="M2 7.1c.2-.35.55-.5 1-.5.55 0 .95.32.95.75 0 .35-.22.6-.72.92L2 9.1h2" stroke="currentColor" stroke-width="1.15" stroke-linecap="round" stroke-linejoin="round"/>',
    '<path d="M2.05 11.1c.2-.22.5-.35.92-.35.52 0 .88.24.88.58 0 .28-.2.48-.55.56.4.08.63.3.63.62 0 .4-.4.68-1 .68-.45 0-.8-.14-.98-.38" stroke="currentColor" stroke-width="1.15" stroke-linecap="round" stroke-linejoin="round"/>',
    '<line x1="5.75" y1="2" x2="5.75" y2="14" stroke="currentColor" stroke-width="1.1" opacity="0.55" stroke-linecap="round"/>',
    '<line x1="8" y1="3.8" x2="14" y2="3.8" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/>',
    '<line x1="8" y1="8" x2="13" y2="8" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/>',
    '<line x1="8" y1="12.2" x2="14" y2="12.2" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/>',
    '</svg>',
].join('');

const NESTED_BLOCK_TAGS = new Set(['UL', 'OL', 'P', 'BLOCKQUOTE', 'PRE', 'TABLE', 'HR', 'DETAILS']);
const IGNORED_INLINE_SELECTOR = 'script, style, .vditor-ir__marker--hide';

function isIgnoredBlock(element) {
    return (
        element.classList.contains('vditor-editor-boundary') ||
        element.tagName === 'SCRIPT' ||
        element.tagName === 'STYLE' ||
        element.tagName === 'WBR'
    );
}

function isNestedBlockBoundary(node) {
    if (node.nodeType !== Node.ELEMENT_NODE) return false;
    return NESTED_BLOCK_TAGS.has(node.tagName) || node.getAttribute('data-block') === '0';
}

function collectExplicitInlineLines(block, stopAtNestedBlocks = false) {
    if (!stopAtNestedBlocks && !block.querySelector('br') && !(block.textContent || '').includes('\n')) {
        return null;
    }

    const tokens = [];
    const walk = (parent) => {
        for (let child = parent.firstChild; child; child = child.nextSibling) {
            if (child.nodeType === Node.TEXT_NODE) {
                const value = child.nodeValue || '';
                if (!value) continue;
                let start = 0;
                for (let i = 0; i < value.length; i++) {
                    if (value.charCodeAt(i) === 10) {
                        if (i > start) {
                            tokens.push({ kind: 'text', node: child, offset: start, length: i - start });
                        }
                        tokens.push({ kind: 'nl', node: child, offset: i });
                        start = i + 1;
                    }
                }
                if (start < value.length) {
                    tokens.push({ kind: 'text', node: child, offset: start, length: value.length - start });
                }
            } else if (child.nodeType === Node.ELEMENT_NODE) {
                if (stopAtNestedBlocks && isNestedBlockBoundary(child)) {
                    continue;
                }
                if (child.matches?.(IGNORED_INLINE_SELECTOR) || child.tagName === 'WBR') {
                    continue;
                }
                if (child.tagName === 'BR') {
                    tokens.push({ kind: 'br', node: child });
                } else if (child.matches?.('img, input, svg, audio, video, hr')) {
                    tokens.push({ kind: 'atom', node: child });
                } else {
                    walk(child);
                }
            }
        }
    };
    walk(block);

    const lines = [{ anchor: null, hasContent: false }];
    for (let i = 0; i < tokens.length; i++) {
        const tok = tokens[i];
        const current = lines[lines.length - 1];
        const isLast = i === tokens.length - 1;
        if (tok.kind === 'br') {
            if (!current.anchor) current.anchor = tok;
            if (isLast && !current.hasContent) {
                // Sole filler <br> on an already-empty final line
                continue;
            }
            lines.push({ anchor: null, hasContent: false });
        } else if (tok.kind === 'nl') {
            if (!current.anchor) current.anchor = tok;
            if (isLast) {
                // Trailing '\n' at the very end of a block is collapsed by HTML/Vditor
                continue;
            }
            lines.push({ anchor: null, hasContent: false });
        } else {
            if (!current.anchor) current.anchor = tok;
            current.hasContent = true;
        }
    }
    return lines;
}

function measureExplicitLines(block, lines, probeRange, blockRect, lineHeight) {
    const measured = [];
    let prevTop = blockRect.top + (parseFloat(getComputedStyle(block).paddingTop) || 0);
    for (let i = 0; i < lines.length; i++) {
        const anchor = lines[i].anchor;
        let top = i === 0 ? prevTop : prevTop + lineHeight;
        let height = lineHeight;
        if (anchor) {
            try {
                if (anchor.kind === 'text' || anchor.kind === 'nl') {
                    const end = Math.min(anchor.node.nodeValue.length, anchor.offset + 1);
                    probeRange.setStart(anchor.node, anchor.offset);
                    probeRange.setEnd(anchor.node, end);
                } else {
                    probeRange.selectNode(anchor.node);
                }
                const rect = probeRange.getClientRects()[0] || (anchor.node.getBoundingClientRect?.());
                if (rect && rect.height > 0) {
                    top = rect.top;
                    height = Math.max(rect.height, Math.min(lineHeight, rect.height * 1.4));
                }
            } catch {
                // Use fallback top = prevTop + lineHeight
            }
        }
        prevTop = top;
        measured.push({ top, height });
    }
    return measured;
}

export function createLineNumbersToolbarItem(getController, language) {
    const zh = language?.toLowerCase().startsWith('zh');
    return {
        name: 'line-numbers',
        tip: zh ? '隐藏行号' : 'Hide line numbers',
        icon: LINE_NUMBERS_ICON,
        click: (event) => {
            event.preventDefault();
            getController()?.toggle();
        },
    };
}

export function bindMarkdownLineNumbers({ editor, initialEnabled = true, language, onToggle }) {
    const zh = language?.toLowerCase().startsWith('zh');
    const vditorRoot = editor.vditor.element;
    const toolbar = editor.vditor.toolbar.element;
    const button = toolbar?.querySelector('[data-type="line-numbers"]');
    const layer = document.createElement('div');
    layer.className = 'vditor-line-numbers';
    layer.setAttribute('aria-hidden', 'true');
    document.body.append(layer);

    let enabled = initialEnabled !== false;
    let scheduled = 0;
    const probeRange = document.createRange();
    const listeners = new AbortController();

    let markedRows = [];
    let visibleNumbers = [];
    const syncDots = () => {
        for (const { y, dot, strip } of markedRows) {
            if (!enabled) {
                dot.style.top = '';
                strip.append(dot);
                continue;
            }
            // A wrapped line may have no number of its own. Keep its dot in
            // the same gutter without marking the next numbered paragraph.
            const line = visibleNumbers.find(entry => Math.abs(entry.centerY - y) < entry.height * 0.45);
            if (line) {
                dot.style.top = '';
                line.item.append(dot);
            } else {
                dot.style.top = y + 'px';
                layer.append(dot);
            }
        }
    };

    const syncButtonAndRoot = () => {
        vditorRoot.dataset.lineNumbers = enabled ? 'true' : 'false';
        layer.hidden = !enabled;
        if (button) {
            button.classList.toggle('vditor-menu--current', enabled);
            button.setAttribute('aria-pressed', String(enabled));
            const label = zh
                ? (enabled ? '隐藏行号' : '显示行号')
                : (enabled ? 'Hide line numbers' : 'Show line numbers');
            button.setAttribute('aria-label', label);
        }
    };

    if (button) {
        button.addEventListener('mousedown', (event) => event.preventDefault(), { signal: listeners.signal });
    }

    const syncThemeVariables = () => {
        const computed = getComputedStyle(vditorRoot);
        const secondColor = computed.getPropertyValue('--second-color').trim();
        const frontColor = computed.getPropertyValue('--front-color').trim();
        if (secondColor) layer.style.setProperty('--vditor-ln-color', secondColor);
        if (frontColor) layer.style.setProperty('--vditor-ln-active-color', frontColor);
    };

    const getActiveRoot = () => editor.vditor[editor.vditor.currentMode]?.element;

    const resolveActiveSelectionInfo = (activeRoot) => {
        if (document.activeElement?.closest?.('.vditor-code-block--cm .cm-editor')) {
            return { inCodeMirror: true, block: null, caretTop: null };
        }
        const sel = document.getSelection();
        if (!sel || sel.rangeCount === 0 || !activeRoot.contains(sel.anchorNode)) {
            return { inCodeMirror: false, block: null, caretTop: null };
        }
        const anchorEl = sel.anchorNode.nodeType === Node.ELEMENT_NODE
            ? sel.anchorNode
            : sel.anchorNode.parentElement;
        const leaf = anchorEl?.closest?.('tr, p, h1, h2, h3, h4, h5, h6, li, hr, summary, pre, div[data-block]');
        const range = sel.getRangeAt(0);
        const rect = range.getClientRects()[0];
        return {
            inCodeMirror: false,
            block: leaf && activeRoot.contains(leaf) ? leaf : null,
            caretTop: rect && rect.height > 0 ? (rect.top + rect.bottom) / 2 : null,
        };
    };

    const paint = () => {
        scheduled = 0;
        if (!enabled) {
            layer.replaceChildren();
            return;
        }
        const activeRoot = getActiveRoot();
        if (!activeRoot || !activeRoot.isConnected) {
            layer.replaceChildren();
            return;
        }

        syncThemeVariables();
        const listItem = activeRoot.querySelector('ol > li:not(.vditor-task)');
        const marker = listItem ? getComputedStyle(listItem, '::marker') : getComputedStyle(activeRoot);
        layer.style.fontSize = marker.fontSize;
        layer.style.fontFamily = marker.fontFamily;

        const rootRect = activeRoot.getBoundingClientRect();
        if (rootRect.width <= 0 || rootRect.height <= 0) {
            layer.replaceChildren();
            return;
        }

        const viewportTop = rootRect.top + activeRoot.clientTop;
        const viewportBottom = viewportTop + activeRoot.clientHeight;
        const rootLeft = rootRect.left + activeRoot.clientLeft;
        layer.style.left = `${rootLeft}px`;
        layer.style.top = `${viewportTop}px`;
        layer.style.height = `${activeRoot.clientHeight}px`;

        const activeSel = resolveActiveSelectionInfo(activeRoot);
        const visibleEntries = [];
        let nextLineNumber = 1;
        let stopBelowViewport = false;

        const pushVisibleLine = (number, screenTop, height, isActive) => {
            const centerY = screenTop + height / 2 - viewportTop;
            if (centerY < -24 || centerY > activeRoot.clientHeight + 24) {
                return;
            }
            visibleEntries.push({ number, centerY, height, isActive });
        };

        const processLeafBlock = (el, stopAtNestedBlocks = false) => {
            const explicitLines = collectExplicitInlineLines(el, stopAtNestedBlocks);
            const count = explicitLines ? explicitLines.length : 1;
            const startNumber = nextLineNumber;
            nextLineNumber += count;

            if (stopBelowViewport) return;
            const rect = el.getBoundingClientRect();
            if (rect.top > viewportBottom + 60) {
                if (el.parentElement === activeRoot) {
                    stopBelowViewport = true;
                }
                return;
            }
            if (rect.bottom < viewportTop - 40 || (rect.width === 0 && rect.height === 0)) {
                return;
            }

            const style = getComputedStyle(el);
            let padTop = parseFloat(style.paddingTop) || 0;
            let lineHeight = parseFloat(style.lineHeight) || Math.min(rect.height || 24, 28) || 24;
            if (el.tagName === 'TR' && el.cells?.length) {
                const cellStyle = getComputedStyle(el.cells[0]);
                padTop = (parseFloat(cellStyle.paddingTop) || 0) + (parseFloat(cellStyle.borderTopWidth) || 0);
                lineHeight = parseFloat(cellStyle.lineHeight) || lineHeight;
            }

            if (!explicitLines || count === 1) {
                const top = el.tagName === 'HR' ? rect.top : rect.top + padTop;
                const h = el.tagName === 'HR' ? Math.max(rect.height, 16) : lineHeight;
                const isActive = !activeSel.inCodeMirror && activeSel.block === el;
                pushVisibleLine(startNumber, top, h, isActive);
                return;
            }

            const measured = measureExplicitLines(el, explicitLines, probeRange, rect, lineHeight);
            let activeIdx = -1;
            if (!activeSel.inCodeMirror && activeSel.block === el) {
                if (activeSel.caretTop !== null) {
                    let bestDist = Infinity;
                    for (let i = 0; i < measured.length; i++) {
                        const mid = measured[i].top + measured[i].height / 2;
                        const dist = Math.abs(mid - activeSel.caretTop);
                        if (dist < bestDist) {
                            bestDist = dist;
                            activeIdx = i;
                        }
                    }
                } else {
                    activeIdx = 0;
                }
            }
            for (let i = 0; i < measured.length; i++) {
                pushVisibleLine(startNumber + i, measured[i].top, measured[i].height, i === activeIdx);
            }
        };

        const visitElement = (el) => {
            if (!el || isIgnoredBlock(el)) return;
            const tag = el.tagName;
            const dataType = el.getAttribute('data-type');

            if (dataType === 'code-block' || dataType === 'math-block' || (tag === 'PRE' && el !== activeRoot)) {
                const cmLayout = editor.getCodeBlockLineLayout?.(el, viewportTop, viewportBottom);
                if (cmLayout) {
                    const startNumber = nextLineNumber;
                    nextLineNumber += cmLayout.totalLines;
                    for (const item of cmLayout.visibleLines) {
                        pushVisibleLine(startNumber + item.offset, item.top, item.height, item.active);
                    }
                    if (!stopBelowViewport && el.parentElement === activeRoot) {
                        const rect = el.getBoundingClientRect();
                        if (rect.top > viewportBottom + 60) stopBelowViewport = true;
                    }
                    return;
                }
                processLeafBlock(el, false);
                return;
            }

            if (tag === 'UL' || tag === 'OL') {
                for (const child of el.children) {
                    if (child.tagName === 'LI') visitListItem(child);
                }
                return;
            }

            if (tag === 'BLOCKQUOTE' || dataType === 'footnotes-block' || dataType === 'footnotes-def') {
                const blockChildren = [...el.children].filter((c) => !isIgnoredBlock(c));
                if (blockChildren.length > 0) {
                    for (const child of blockChildren) {
                        visitElement(child);
                    }
                } else {
                    processLeafBlock(el, false);
                }
                return;
            }

            if (tag === 'TABLE') {
                const rows = el.rows;
                if (rows && rows.length > 0) {
                    for (let i = 0; i < rows.length; i++) {
                        processLeafBlock(rows[i], false);
                    }
                } else {
                    processLeafBlock(el, false);
                }
                return;
            }

            if (tag === 'DETAILS') {
                const summary = el.querySelector(':scope > summary');
                if (summary) processLeafBlock(summary, false);
                if (el.open) {
                    for (const child of el.children) {
                        if (child !== summary) visitElement(child);
                    }
                }
                return;
            }

            processLeafBlock(el, false);
        };

        const visitListItem = (li) => {
            const firstElementChild = [...li.children].find((c) => !isIgnoredBlock(c) && c.tagName !== 'INPUT');
            const startsWithNestedBlock = firstElementChild && isNestedBlockBoundary(firstElementChild) &&
                !hasNonEmptyLeadingText(li, firstElementChild);

            if (!startsWithNestedBlock) {
                processLeafBlock(li, true);
            }
            for (const child of li.children) {
                if (isNestedBlockBoundary(child)) {
                    visitElement(child);
                }
            }
        };

        for (const child of activeRoot.children) {
            visitElement(child);
        }

        if (nextLineNumber === 1) {
            // Completely empty document fallback: always display line 1
            const lineHeight = parseFloat(getComputedStyle(activeRoot).lineHeight) || 24;
            pushVisibleLine(1, viewportTop + 18, lineHeight, document.activeElement === activeRoot);
        }

        // Count the whole document so scrolling never changes the text width.
        const digits = String(nextLineNumber - 1).length;
        layer.style.width = `calc(${digits}ch + 6px)`;
        const width = layer.getBoundingClientRect().width + 'px';
        if (vditorRoot.style.getPropertyValue('--line-number-width') !== width) {
            vditorRoot.style.setProperty('--line-number-width', width);
            refresh();
        }
        const fragment = document.createDocumentFragment();
        for (const entry of visibleEntries) {
            const item = document.createElement('span');
            item.className = entry.isActive
                ? 'vditor-line-numbers__item vditor-line-numbers__item--active'
                : 'vditor-line-numbers__item';
            item.textContent = String(entry.number);
            item.style.top = `${Math.round(entry.centerY * 10) / 10}px`;
            entry.item = item;
            fragment.append(item);
        }
        layer.replaceChildren(fragment);
        visibleNumbers = visibleEntries;
        syncDots();
    };

    const refresh = () => {
        if (!enabled || scheduled) return;
        scheduled = requestAnimationFrame(paint);
    };

    const setEnabled = (next, notify = false) => {
        const normalized = Boolean(next);
        if (enabled === normalized) {
            syncButtonAndRoot();
            return;
        }
        enabled = normalized;
        syncButtonAndRoot();
        if (scheduled) {
            cancelAnimationFrame(scheduled);
            scheduled = 0;
        }
        if (enabled) {
            refresh();
        } else {
            layer.replaceChildren();
            visibleNumbers = [];
            syncDots();
        }
        if (notify) {
            onToggle?.(enabled);
        }
    };

    const toggle = () => setEnabled(!enabled, true);

    syncButtonAndRoot();

    const resizeObserver = new ResizeObserver(refresh);
    const mutationObserver = new MutationObserver(refresh);
    resizeObserver.observe(vditorRoot);
    mutationObserver.observe(vditorRoot, {
        attributes: true,
        attributeFilter: ['class', 'style', 'data-editor-theme', 'data-page-width-mode'],
    });

    for (const surface of [editor.vditor.wysiwyg?.element, editor.vditor.ir?.element]) {
        if (!surface) continue;
        resizeObserver.observe(surface);
        mutationObserver.observe(surface, { subtree: true, childList: true, characterData: true });
        if (surface.parentElement) {
            mutationObserver.observe(surface.parentElement, { attributes: true, attributeFilter: ['style', 'class'] });
        }
    }
    if (editor.vditor.outline?.element) {
        resizeObserver.observe(editor.vditor.outline.element);
        mutationObserver.observe(editor.vditor.outline.element, { attributes: true, attributeFilter: ['style', 'class'] });
    }

    const eventOpts = { capture: true, passive: true, signal: listeners.signal };
    document.addEventListener('scroll', refresh, eventOpts);
    document.addEventListener('selectionchange', refresh, eventOpts);
    document.addEventListener('keyup', refresh, eventOpts);
    document.addEventListener('pointerup', refresh, eventOpts);
    document.addEventListener('focusin', refresh, eventOpts);
    document.addEventListener('focusout', refresh, eventOpts);
    window.addEventListener('resize', refresh, eventOpts);
    document.fonts?.ready?.then(() => {
        if (!listeners.signal.aborted) refresh();
    });

    refresh();

    return {
        isEnabled: () => enabled,
        setMarkedRows(rows) {
            for (const { dot } of markedRows) dot.remove();
            markedRows = rows;
            syncDots();
        },
        setEnabled,
        toggle,
        refresh,
        dispose() {
            listeners.abort();
            resizeObserver.disconnect();
            mutationObserver.disconnect();
            if (scheduled) cancelAnimationFrame(scheduled);
            layer.remove();
        },
    };
}

function hasNonEmptyLeadingText(parent, stopBeforeChild) {
    for (let node = parent.firstChild; node && node !== stopBeforeChild; node = node.nextSibling) {
        if (node.nodeType === Node.TEXT_NODE && (node.nodeValue || '').replace(/\u200b/g, '').trim()) {
            return true;
        }
        if (node.nodeType === Node.ELEMENT_NODE && node.tagName !== 'INPUT' && node.tagName !== 'WBR') {
            return true;
        }
    }
    return false;
}
