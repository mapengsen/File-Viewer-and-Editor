import { defaultKeymap, history, indentLess, indentMore, indentWithTab } from '@codemirror/commands';
import { html } from '@codemirror/lang-html';
import { openSearchPanel, search, searchKeymap } from '@codemirror/search';
import { Compartment, EditorState, Transaction } from '@codemirror/state';
import {
    EditorView,
    highlightActiveLine,
    highlightActiveLineGutter,
    keymap,
    lineNumbers,
} from '@codemirror/view';
import { useCallback, useEffect, useRef } from 'react';
import { useFindShortcut } from '../../util/findShortcut';
import { rememberCaret, rememberCodeScroll, savedCaret } from '../../util/codePosition';
import { codeLineMarks } from '../../util/codeLineMarks';
import { codeShortcuts } from '../../util/codeShortcuts';
import { svgEditorTheme, svgSyntaxHighlighting } from './svgCodeMirrorTheme';

interface SvgCodeEditorProps {
    value: string;
    onChange: (value: string) => void;
    lineWrap?: boolean;
}

function handleTabKey(event: KeyboardEvent, view: EditorView): boolean {
    if (event.key !== 'Tab') return false;
    event.preventDefault();
    event.stopPropagation();
    const command = event.shiftKey ? indentLess : indentMore;
    return command(view);
}

export default function SvgCodeEditor({ value, onChange, lineWrap = false }: SvgCodeEditorProps) {
    const containerRef = useRef<HTMLDivElement>(null);
    const viewRef = useRef<EditorView | null>(null);
    const onChangeRef = useRef(onChange);
    const lineWrapCompartmentRef = useRef(new Compartment());
    const initialValueRef = useRef(value);
    const initialLineWrapRef = useRef(lineWrap);

    useFindShortcut(useCallback(() => {
        const view = viewRef.current;
        if (view) openSearchPanel(view);
    }, []));

    useEffect(() => {
        onChangeRef.current = onChange;
    }, [onChange]);

    useEffect(() => {
        if (!containerRef.current) return;

        const updateListener = EditorView.updateListener.of((update) => {
            if (update.docChanged) {
                onChangeRef.current(update.state.doc.toString());
            }
        });

        const state = EditorState.create({
            doc: initialValueRef.current,
            selection: { anchor: savedCaret(initialValueRef.current.length) },
            extensions: [
                EditorState.tabSize.of(2),
                lineNumbers(),
                codeLineMarks(),
                rememberCaret,
                highlightActiveLineGutter(),
                highlightActiveLine(),
                history(),
                EditorView.domEventHandlers({
                    keydown: handleTabKey,
                }),
                search({ top: true }),
                codeShortcuts,
                keymap.of([indentWithTab, ...defaultKeymap, ...searchKeymap.filter(binding => !['Mod-f', 'Mod-Alt-f'].includes(binding.key))]),
                html(),
                svgEditorTheme,
                svgSyntaxHighlighting,
                lineWrapCompartmentRef.current.of(initialLineWrapRef.current ? EditorView.lineWrapping : []),
                updateListener,
            ],
        });

        const view = new EditorView({ state, parent: containerRef.current });
        viewRef.current = view;
        const detach = rememberCodeScroll(view);

        return () => {
            detach();
            view.destroy();
            viewRef.current = null;
        };
    }, []);

    useEffect(() => {
        const view = viewRef.current;
        if (!view) return;

        view.dispatch({
            effects: lineWrapCompartmentRef.current.reconfigure(lineWrap ? EditorView.lineWrapping : []),
        });
    }, [lineWrap]);

    useEffect(() => {
        const view = viewRef.current;
        if (!view) return;

        const current = view.state.doc.toString();
        if (value === current) return;

        view.dispatch({
            changes: { from: 0, to: view.state.doc.length, insert: value },
            selection: { anchor: Math.min(view.state.selection.main.head, value.replace(/\r\n/g, '\n').length) },
            annotations: Transaction.userEvent.of('input.snapshot'),
        });
    }, [value]);

    return <div className="svg-viewer__codemirror" ref={containerRef} />;
}
