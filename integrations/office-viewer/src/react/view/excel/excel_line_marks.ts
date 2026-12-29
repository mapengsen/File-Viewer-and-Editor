import { isLineMarkShortcut, onLineMarkRequest } from '../../../../resource/line-mark-button.mjs';
import { getConfigs } from '../../util/vscodeConfig';
import { loadRowMarks, saveRowMarks, toggleRowMarks } from '../../util/gridLineMarks';

export function bindSpreadsheetLineMarks(sheet, getSheetIndex: () => number, cacheId: string) {
    const layer = document.createElement('div');
    layer.className = 'markdown-line-marks spreadsheet-row-marks';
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

    function toggleMarks(start: number, end = start) {
        load();
        marks = toggleRowMarks(marks, start, end);
        saveRowMarks(key, marks);
        paint();
    }

    const preview = document.createElement('button');
    preview.type = 'button';
    preview.tabIndex = -1;
    preview.className = 'file-line-mark-dot file-line-mark-preview';
    preview.title = getConfigs()?.language?.startsWith('zh') ? '标记此行' : 'Mark this row';
    preview.setAttribute('aria-label', preview.title);
    preview.style.left = '8px';
    let hovered = -1;
    preview.addEventListener('mousedown', event => event.preventDefault());
    preview.addEventListener('click', () => {
        if (hovered >= 0) toggleMarks(hovered);
    });

    function paint() {
        load();
        layer.replaceChildren();
        hovered = -1;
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
            const dot = document.createElement('button');
            dot.type = 'button';
            dot.title = getConfigs()?.language?.startsWith('zh') ? '取消行标记' : 'Remove row mark';
            dot.setAttribute('aria-label', dot.title);
            dot.addEventListener('mousedown', event => event.preventDefault());
            dot.addEventListener('click', () => toggleMarks(row));
            strip.append(dot);
            layer.append(strip);
        }
    }

    function hidePreview() {
        hovered = -1;
        preview.remove();
    }

    // The sheet is canvas-backed. Use its row hit testing for frozen, hidden
    // and resized rows rather than assuming a fixed row height.
    document.addEventListener('pointermove', event => {
        if (event.target === preview) return;
        const data = sheet.data;
        const box = canvas.getBoundingClientRect();
        const scale = box.height / data.viewHeight();
        const x = (event.clientX - box.left) / scale;
        const y = (event.clientY - box.top) / scale;
        if (event.buttons || !(scale > 0) || x < 0 || x > data.cols.indexWidth ||
            y < data.rows.height || event.clientY > box.bottom) return hidePreview();
        const { ri, top, height } = data.getCellRectByXY(0, y);
        if (ri < 0 || ri >= data.rows.len || marks.has(ri) || y >= top + height) return hidePreview();
        hovered = ri;
        preview.style.top = ((top + height / 2) * scale) + 'px';
        if (!preview.isConnected) layer.append(preview);
    }, { capture: true, signal: events.signal });
    document.documentElement.addEventListener('pointerleave', hidePreview, { signal: events.signal });
    sheet.table.onRender = paint;
    document.addEventListener('pointerdown', event => {
        if ((event.target as Element).closest?.('[data-line-mark-button]')) return;
        if (!layer.contains(event.target as Node)) focused = sheet.el.el.contains(event.target);
    }, { capture: true, signal: events.signal });
    function toggleSelection() {
        const { sri, eri } = sheet.data.selector.range;
        if (sri < 0 || eri < 0) return false;
        toggleMarks(sri, eri);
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
