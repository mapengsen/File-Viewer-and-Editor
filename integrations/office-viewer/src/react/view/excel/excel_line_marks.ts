import { isLineMarkShortcut, onLineMarkRequest } from '../../../../resource/line-mark-button.mjs';
import { loadRowMarks, saveRowMarks, toggleRowMarks } from '../../util/gridLineMarks';

export function bindSpreadsheetLineMarks(sheet, getSheetIndex: () => number, cacheId: string) {
    const layer = document.createElement('div');
    layer.className = 'markdown-line-marks spreadsheet-row-marks';
    layer.setAttribute('aria-hidden', 'true');
    document.body.append(layer);
    const events = new AbortController();
    let key = '';
    let marks = new Set<number>();
    let focused = false;
    const canvas: HTMLCanvasElement = sheet.table.el;

    function load() {
        const next = cacheId + '-grid-line-marks-' + getSheetIndex();
        if (next === key) return;
        key = next;
        marks = new Set(loadRowMarks(key));
    }

    function paint() {
        load();
        layer.replaceChildren();
        const data = sheet.data;
        const box = canvas.getBoundingClientRect();
        const scale = box.height / data.viewHeight();
        if (!Number.isFinite(scale) || scale <= 0) return;
        layer.style.left = `${box.left}px`;
        layer.style.top = `${box.top}px`;
        layer.style.width = `${box.width}px`;
        layer.style.height = `${box.height}px`;
        for (const row of marks) {
            if (row >= data.rows.len || data.exceptRowSet.has(row)) continue;
            const rect = data.getRect({ sri: row, sci: 0, eri: row, eci: 0 });
            const cut = data.rows.height + (row < data.freeze[0] ? 0 : data.freezeTotalHeight());
            const top = Math.max(cut, rect.top + data.rows.height);
            const bottom = Math.min(data.viewHeight(), rect.top + data.rows.height + rect.height);
            if (top >= bottom) continue;
            const strip = document.createElement('div');
            strip.className = 'markdown-line-mark';
            strip.style.top = `${(top + bottom) * scale / 2}px`;
            strip.style.height = `${(bottom - top) * scale}px`;
            // Align with the canvas row header, including when zoomed or frozen.
            const dot = document.createElement('span');
            dot.className = 'file-line-mark-dot';
            const zoom = data.getZoomScale();
            const size = Math.min(5 * zoom, (bottom - top) / 4);
            dot.style.width = dot.style.height = size * scale + 'px';
            dot.style.left = (data.cols.indexWidth / 2) * scale + 'px';
            dot.style.bottom = Math.max(0, (bottom - top) / 2 - 6 * zoom - size) * scale + 'px';
            strip.append(dot);
            layer.append(strip);
        }
    }

    sheet.table.onRender = paint;
    document.addEventListener('pointerdown', event => {
        if ((event.target as Element).closest?.('[data-line-mark-button]')) return;
        if (!layer.contains(event.target as Node)) focused = sheet.el.el.contains(event.target);
    }, { capture: true, signal: events.signal });
    function toggleSelection() {
        const { sri, eri } = sheet.data.selector.range;
        if (sri < 0 || eri < 0) return false;
        load();
        marks = toggleRowMarks(marks, sri, eri);
        saveRowMarks(key, marks);
        paint();
        return true;
    }
    onLineMarkRequest(toggleSelection, events.signal);
    document.addEventListener('keydown', event => {
        if (!isLineMarkShortcut(event) || event.repeat) return;
        const target = event.target as Element;
        const selectionInput = target === sheet.selector.br.hideInput?.el;
        if (!selectionInput && (!focused || target.closest?.('input, textarea, [contenteditable=true]'))) return;
        if (toggleSelection()) {
            event.preventDefault();
            event.stopPropagation();
        }
    }, { capture: true, signal: events.signal });
    paint();
    return () => {
        events.abort();
        sheet.table.onRender = undefined;
        layer.remove();
    };
}
