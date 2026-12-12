import { historyKeymap, redo, undo } from '@codemirror/commands';
import { openSearchPanel } from '@codemirror/search';
import { EditorView, keymap } from '@codemirror/view';
import { matchesShortcut } from '../../../resource/shortcuts.mjs';

const actions = [
    { name: 'find', fallback: 'mod+f', run: openSearchPanel },
    { name: 'replace', fallback: 'mod+alt+f', run(view: EditorView) {
        const opened = openSearchPanel(view);
        view.dom.querySelector<HTMLInputElement>('.cm-search input[name=replace]')?.focus();
        return opened;
    } },
    { name: 'undo', fallback: 'mod+z', run: undo },
    { name: 'redo', fallback: ['mod+y', 'mod+shift+z'], run: redo },
];

export const codeShortcuts = [
    EditorView.domEventHandlers({
        keydown(event, view) {
            const action = actions.find(action => matchesShortcut(event, action.name, action.fallback));
            if (!action) return false;
            event.preventDefault();
            action.run(view);
            return true;
        },
    }),
    keymap.of(historyKeymap.filter(binding => binding.run !== undo && binding.run !== redo)),
];
