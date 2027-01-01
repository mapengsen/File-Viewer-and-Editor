import { LineMarkButton } from '../../util/LineMarkButton';
import { defaultKeymap, history, indentWithTab } from '@codemirror/commands';
import { bracketMatching, StreamLanguage } from '@codemirror/language';
import { toml } from '@codemirror/legacy-modes/mode/toml';
import { search, searchKeymap } from '@codemirror/search';
import { Compartment, EditorState, Transaction } from '@codemirror/state';
import { drawSelection, EditorView, highlightActiveLine, keymap, lineNumbers } from '@codemirror/view';
import { useEffect, useRef, useState } from 'react';
import { handler, matchesShortcut } from '../../util/vscode';
import { getConfigs } from '../../util/vscodeConfig';
import { rememberCaret, rememberCodeScroll, savedCaret } from '../../util/codePosition';
import { codeLineMarks } from '../../util/codeLineMarks';
import { codeShortcuts } from '../../util/codeShortcuts';
import { svgEditorTheme, svgSyntaxHighlighting } from '../svg/svgCodeMirrorTheme';
import './tomlEditor.css';

interface Snapshot {
    text: string;
    version: number;
    reset?: boolean;
}

interface Problem {
    line: number;
    column: number;
    message: string;
}

export default function TomlEditor() {
    const container = useRef<HTMLDivElement>(null);
    const actions = useRef<(action: 'format' | 'save' | 'reload' | 'problem') => void>(() => {});
    const [ready, setReady] = useState(false);
    const [conflict, setConflict] = useState(false);
    const [problem, setProblem] = useState<Problem>();
    const chinese = getConfigs()?.language?.startsWith('zh');

    useEffect(() => {
        if (!container.current) return;
        let latest: Snapshot | undefined;
        let detachScroll: (() => void) | undefined;
        let pending = false;
        let blocked = false;
        let saveQueued = false;
        let formatQueued = false;
        let formatting = false;
        let currentProblem: Problem | undefined;
        const editable = new Compartment();
        const lineMarks = new Compartment();

        function flush() {
            if (!latest || pending || blocked) return;
            const text = view.state.doc.toString();
            if (text !== latest.text) {
                pending = true;
                handler.emit('tomlEdit', { version: latest.version, text });
                return;
            }
            if (formatting) return;
            if (formatQueued) {
                formatQueued = false;
                formatting = true;
                handler.emit('tomlFormat');
            } else if (saveQueued) {
                saveQueued = false;
                handler.emit('tomlSave');
            }
        }

        actions.current = action => {
            if (action === 'reload') {
                handler.emit('init');
            } else if (action === 'problem') {
                if (!currentProblem || currentProblem.line > view.state.doc.lines) return;
                const line = view.state.doc.line(currentProblem.line);
                view.dispatch({ selection: { anchor: Math.min(line.to, line.from + currentProblem.column - 1) }, scrollIntoView: true });
                view.focus();
            } else {
                if (action === 'save') saveQueued = true;
                if (action === 'format') formatQueued = true;
                flush();
            }
        };

        const view = new EditorView({
            parent: container.current,
            state: EditorState.create({ extensions: [
                editable.of(EditorView.editable.of(false)),
                StreamLanguage.define(toml),
                svgEditorTheme,
                svgSyntaxHighlighting,
                lineNumbers(),
                lineMarks.of([]),
                drawSelection(),
                highlightActiveLine(),
                bracketMatching(),
                history(),
                search({ top: true }),
                codeShortcuts,
                rememberCaret,
                EditorView.domEventHandlers({
                    keydown(event) {
                        for (const [action, fallback] of [['save', 'mod+s'], ['format', 'alt+shift+f']] as const) {
                            if (!matchesShortcut(event, action, fallback)) continue;
                            event.preventDefault();
                            actions.current(action);
                            return true;
                        }
                        if ((event.ctrlKey || event.metaKey) && event.code === 'KeyV') event.stopPropagation();
                    },
                }),
                keymap.of([
                    indentWithTab, ...defaultKeymap, ...searchKeymap.filter(binding => !['Mod-f', 'Mod-Alt-f'].includes(binding.key)),
                ]),
                EditorView.updateListener.of(update => {
                    if (update.docChanged && update.transactions.some(tr => !tr.isUserEvent('input.snapshot'))) flush();
                }),
            ] }),
        });

        function blockEdits() {
            blocked = true;
            pending = saveQueued = formatQueued = formatting = false;
            setConflict(true);
        }

        function receive(event: MessageEvent) {
            const { type, content } = event.data ?? {};
            switch (type) {
                case 'tomlSnapshot': {
                    const next: Snapshot = content;
                    if (!next.reset && (blocked || pending || (latest && view.state.doc.toString() !== latest.text))) {
                        blockEdits();
                        return;
                    }
                    latest = next;
                    if (next.reset) {
                        blocked = pending = saveQueued = formatQueued = formatting = false;
                        setConflict(false);
                        setReady(true);
                        document.getElementById('fve-first-frame')?.remove();
                    }
                    const text = view.state.toText(next.text);
                    view.dispatch({
                        changes: { from: 0, to: view.state.doc.length, insert: text },
                        selection: { anchor: savedCaret(text.length) },
                        effects: [editable.reconfigure(EditorView.editable.of(true)), ...(next.reset ? [lineMarks.reconfigure(codeLineMarks())] : [])],
                        annotations: [Transaction.userEvent.of('input.snapshot'), Transaction.addToHistory.of(false)],
                    });
                    detachScroll ??= rememberCodeScroll(view);
                    break;
                }
                case 'tomlAck':
                    if (blocked) return;
                    pending = false;
                    latest = content;
                    flush();
                    break;
                case 'tomlConflict':
                    blockEdits();
                    break;
                case 'tomlFormatted':
                    formatting = false;
                    if (!blocked && !pending && latest?.version === content.version && view.state.doc.toString() === latest.text && typeof content.text === 'string' && content.text !== latest.text) {
                        view.dispatch({
                            changes: { from: 0, to: view.state.doc.length, insert: content.text },
                            annotations: Transaction.userEvent.of('input.format'),
                        });
                    }
                    flush();
                    break;
                case 'tomlProblem':
                    if (!blocked && latest?.version === content.version) {
                        currentProblem = content.issue;
                        setProblem(currentProblem);
                    }
                    break;
            }
        }

        window.addEventListener('message', receive);
        handler.emit('init');
        return () => {
            window.removeEventListener('message', receive);
            detachScroll?.();
            view.destroy();
        };
    }, []);

    return <div className="toml-editor">
        <div className="toml-toolbar" role="toolbar" aria-label={chinese ? 'TOML 工具' : 'TOML tools'}>
            <LineMarkButton disabled={!ready} />
            <button type="button" disabled={!ready || conflict} onClick={() => actions.current('format')}>{chinese ? '格式化文档' : 'Format Document'}</button>
            <button type="button" disabled={!ready || conflict} onClick={() => actions.current('save')}>{chinese ? '保存' : 'Save'}</button>
        </div>
        {conflict && <div className="toml-warning" role="alert">
            {chinese ? '文件已在其他位置更新。请复制当前草稿，再重新加载。' : 'The file changed elsewhere. Copy your draft before reloading.'}
            <button type="button" onClick={() => actions.current('reload')}>{chinese ? '重新加载' : 'Reload file'}</button>
        </div>}
        <div className="toml-source" ref={container} />
        {!conflict && problem && <button type="button" className="toml-problem" onClick={() => actions.current('problem')}>
            {problem.line}:{problem.column} {problem.message}
        </button>}
    </div>;
}
