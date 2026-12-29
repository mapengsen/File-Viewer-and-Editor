import { RangeSet, StateEffect, StateField } from '@codemirror/state';
import { Decoration, EditorView, GutterMarker, gutter, ViewPlugin } from '@codemirror/view';
import { isLineMarkShortcut, onLineMarkRequest } from '../../../resource/line-mark-button.mjs';
import { getConfigs } from './vscodeConfig';

export function codeLineMarks() {
    const config = getConfigs();
    const key = config?.documentCacheId && config.documentCacheId + '-source-line-marks';
    const toggle = StateEffect.define<number[]>();
    let saved: number[] = [];
    if (key) {
        try {
            const value = JSON.parse(localStorage.getItem(key) || '[]');
            if (Array.isArray(value)) saved = value.filter(n => Number.isInteger(n) && n > 0);
        } catch { }
    }

    const marks = StateField.define<readonly number[]>({
        create: state => saved.filter(n => n <= state.doc.lines).map(n => state.doc.line(n).from),
        update(value, tr) {
            const replacesDocument = tr.isUserEvent('input.snapshot') || tr.isUserEvent('input.format');
            const map = new Set(value.map(pos => replacesDocument
                ? tr.newDoc.line(Math.min(tr.newDoc.lines, tr.startState.doc.lineAt(pos).number)).from
                : tr.newDoc.lineAt(tr.changes.mapPos(pos, 1)).from));
            for (const effect of tr.effects) {
                if (effect.is(toggle)) {
                    const clear = effect.value.every(pos => map.has(pos));
                    for (const pos of effect.value) clear ? map.delete(pos) : map.add(pos);
                }
            }
            const result = [...map].sort((a, b) => a - b);
            return value.length === result.length && value.every((pos, i) => pos === result[i]) ? value : result;
        },
        provide: field => EditorView.decorations.from(field, positions => Decoration.set(positions.map(pos => Decoration.line({ class: 'file-code-line-marked' }).range(pos)))),
    });

    class Dot extends GutterMarker {
        constructor(private marked: boolean) { super(); }
        toDOM(view: EditorView) {
            const button = view.dom.ownerDocument.createElement('button');
            button.type = 'button';
            button.className = 'file-line-mark-dot';
            const zh = config?.language?.startsWith('zh');
            button.title = this.marked ? (zh ? '取消行标记' : 'Remove line mark') : (zh ? '标记此行' : 'Mark this line');
            if (!this.marked) {
                button.classList.add('file-line-mark-preview');
                button.tabIndex = -1;
            }
            button.setAttribute('aria-label', button.title);
            return button;
        }
    }
    function toggleSelection(view: EditorView) {
        const positions = new Set<number>();
        const { doc, selection } = view.state;
        for (const range of selection.ranges) {
            const start = doc.lineAt(range.from).number;
            const end = doc.lineAt(range.empty ? range.to : range.to - 1).number;
            for (let number = start; number <= end; number++) positions.add(doc.line(number).from);
        }
        view.dispatch({ effects: toggle.of([...positions]) });
    }

    const dot = new Dot(true);
    const preview = new Dot(false);
    return [marks, gutter({
        class: 'file-code-line-gutter',
        markers: view => RangeSet.of(view.state.field(marks).map(pos => dot.range(pos))),
        lineMarker: (_view, _line, markers) => markers.length ? null : preview,
        initialSpacer: () => preview,
        domEventHandlers: {
            mousedown(_view, _line, event) {
                if (!(event.target as Element).closest('.file-line-mark-dot')) return false;
                event.preventDefault();
                return true;
            },
            click(view, line, event) {
                if (!(event.target as Element).closest('.file-line-mark-dot')) return false;
                view.dispatch({ effects: toggle.of([line.from]) });
                return true;
            },
        },
    }), ViewPlugin.define(view => ({
        destroy: onLineMarkRequest(() => toggleSelection(view)),
    })), EditorView.domEventHandlers({
        keydown(event, view) {
            if (!isLineMarkShortcut(event)) return false;
            event.preventDefault();
            event.stopPropagation();
            if (!event.repeat) toggleSelection(view);
            return true;
        },
    }), EditorView.updateListener.of(update => {
        if (!key || !update.transactions.length) return;
        const positions = update.state.field(marks);
        if (!update.docChanged && positions === update.startState.field(marks, false)) return;
        try { localStorage.setItem(key, JSON.stringify(positions.map(pos => update.state.doc.lineAt(pos).number))); } catch { }
    })];
}
