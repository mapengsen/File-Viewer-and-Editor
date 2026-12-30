import { RangeSet, StateEffect, StateField } from '@codemirror/state';
import { Decoration, EditorView, GutterMarker, lineNumberMarkers, ViewPlugin } from '@codemirror/view';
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

    class MarkedNumber extends GutterMarker {
        constructor(readonly number: number) { super(); }
        eq(other: MarkedNumber) { return this.number === other.number; }
        toDOM(view: EditorView) {
            const doc = view.dom.ownerDocument;
            const label = doc.createElement('span');
            label.className = 'file-marked-number';
            label.textContent = String(this.number);
            const dot = doc.createElement('span');
            dot.className = 'file-line-mark-dot';
            label.append(dot);
            return label;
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

    return [marks, lineNumberMarkers.compute([marks, 'doc'], state =>
        RangeSet.of(state.field(marks).map(pos => new MarkedNumber(state.doc.lineAt(pos).number).range(pos)))
    ), ViewPlugin.define(view => ({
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
