import { EditorView } from '@codemirror/view';
import { rememberScroll } from '../../../resource/view-position.mjs';
import { position } from './viewPosition';

export const rememberCaret = EditorView.updateListener.of(update => {
    if (update.selectionSet || update.docChanged) {
        position('caret').write({ head: update.state.selection.main.head });
    }
});

export function savedCaret(length: number) {
    const { head } = position('caret').read();
    return Number.isSafeInteger(head) ? Math.max(0, Math.min(head, length)) : 0;
}

export function rememberCodeScroll(view: EditorView) {
    return rememberScroll(view.scrollDOM, position('scroll'));
}
