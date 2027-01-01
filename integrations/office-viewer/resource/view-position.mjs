// Keep view data out of document contents. Use the original URI, never a
// transient webview URL (which changes on refresh and on remote connections).
export function positionStore(uri, viewer) {
    const key = 'fileEditor.position:' + viewer + ':' + uri;
    return {
        read() {
            if (!uri) return {};
            try {
                const value = JSON.parse(localStorage.getItem(key));
                return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
            } catch { return {}; }
        },
        write(value) {
            if (!uri) return;
            try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* Storage unavailable or full. */ }
        },
    };
}

export function rememberScroll(element, store) {
    const saved = store.read();
    const x = Number.isFinite(saved.x) ? saved.x : 0;
    const y = Number.isFinite(saved.y) ? saved.y : 0;
    const win = element.ownerDocument.defaultView;
    const target = element.ownerDocument.scrollingElement === element ? element.ownerDocument : element;
    const events = new AbortController();
    const input = new AbortController();
    const options = { passive: true, signal: events.signal };
    let pending = Boolean(x || y);
    let timer, settled, frame, observer;
    function stopRestoring() {
        pending = false;
        input.abort();
        observer?.disconnect();
        win.clearTimeout(timer);
        win.clearTimeout(settled);
    }
    function restore() {
        if (!pending || !element.clientWidth || !element.clientHeight) return;
        // A preloaded, hidden tab may have no layout until it is shown.
        timer ??= win.setTimeout(stopRestoring, 5000);
        if (element.scrollLeft !== x) element.scrollLeft = x;
        if (element.scrollTop !== y) element.scrollTop = y;
        // The editor can reposition its caret or remeasure virtual lines after
        // the first successful scroll. Let these layout changes settle first.
        win.clearTimeout(settled);
        if (Math.abs(element.scrollLeft - x) < 1 && Math.abs(element.scrollTop - y) < 1) {
            settled = win.setTimeout(stopRestoring, 250);
        }
    }
    function save() {
        if (!pending && element.isConnected && element.clientHeight && element.clientWidth) {
            store.write({ x: element.scrollLeft, y: element.scrollTop });
        }
    }
    if (pending) {
        // Pages, virtual rows and embedded images may become scrollable after mount.
        observer = new ResizeObserver(restore);
        observer.observe(element);
        // Avoid observing thousands of individual glyphs or rows.
        if (element.firstElementChild) observer.observe(element.firstElementChild);
        if (element.lastElementChild) observer.observe(element.lastElementChild);
        for (const type of ['wheel', 'pointerdown', 'touchstart', 'keydown']) {
            element.ownerDocument.addEventListener(type, stopRestoring, { passive: true, capture: true, signal: input.signal });
        }
        win.requestAnimationFrame(restore);
    }
    target.addEventListener('scroll', () => {
        if (frame) return;
        if (pending) {
            frame = win.requestAnimationFrame(() => { frame = 0; restore(); });
            return;
        }
        frame = win.requestAnimationFrame(() => { frame = 0; save(); });
    }, options);
    win.addEventListener('pagehide', save, options);
    element.ownerDocument.addEventListener('visibilitychange', () => {
        if (element.ownerDocument.hidden) save();
    }, options);
    return () => {
        if (frame) { win.cancelAnimationFrame(frame); save(); }
        events.abort();
        stopRestoring();
    };
}
