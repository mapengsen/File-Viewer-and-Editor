import {
    Diagnostic,
    DiagnosticSeverity,
    EndOfLine,
    ExtensionContext,
    FormattingOptions,
    languages,
    Position,
    Range,
    TextDocument,
    TextEdit,
    workspace,
} from 'vscode';
import { parse, TomlError } from 'smol-toml';

function parseToml(text: string) {
    return parse(text, { integersAsBigInt: true });
}

export async function formatToml(text: string, options: FormattingOptions, eol: EndOfLine): Promise<string> {
    if (!text.trim()) return text;
    try {
        parseToml(text);
        const { format } = await import('@wasm-fmt/taplo_fmt/node');
        const bom = text.charCodeAt(0) === 0xfeff ? '\uFEFF' : '';
        const formatted = bom + format(text.slice(bom.length), {
            indent_string: options.insertSpaces ? ' '.repeat(options.tabSize) : '\t',
            crlf: eol === EndOfLine.CRLF,
        });
        parseToml(formatted);
        return formatted;
    } catch (error) {
        if (error instanceof TomlError) return text;
        throw error;
    }
}

export function activateToml(context: ExtensionContext): void {
    const diagnostics = languages.createDiagnosticCollection('fileEditor.toml');
    const pending = new Map<string, ReturnType<typeof setTimeout>>();

    function validate(document: TextDocument) {
        const text = document.getText();
        try {
            parseToml(text);
            diagnostics.delete(document.uri);
        } catch (error) {
            if (!(error instanceof TomlError)) throw error;
            const start = document.validatePosition(new Position(error.line - 1, error.column - 1));
            const point = text.codePointAt(document.offsetAt(start));
            const end = document.validatePosition(start.translate(0, (point ?? 0) > 0xffff ? 2 : 1));
            const diagnostic = new Diagnostic(new Range(start, end), error.message.split('\n', 1)[0], DiagnosticSeverity.Error);
            diagnostic.source = 'TOML';
            diagnostics.set(document.uri, [diagnostic]);
        }
    }

    function scheduleValidation(document: TextDocument) {
        if (document.languageId !== 'toml') return;
        const key = document.uri.toString();
        clearTimeout(pending.get(key));
        pending.set(key, setTimeout(() => {
            pending.delete(key);
            if (!document.isClosed && document.languageId === 'toml') validate(document);
        }, 250));
    }

    context.subscriptions.push(
        diagnostics,
        { dispose: () => pending.forEach(timer => clearTimeout(timer)) },
        workspace.onDidOpenTextDocument(scheduleValidation),
        workspace.onDidChangeTextDocument(event => {
            if (event.contentChanges.length) scheduleValidation(event.document);
        }),
        workspace.onDidCloseTextDocument(document => {
            const key = document.uri.toString();
            clearTimeout(pending.get(key));
            pending.delete(key);
            diagnostics.delete(document.uri);
        }),
        languages.registerDocumentFormattingEditProvider({ language: 'toml' }, {
            async provideDocumentFormattingEdits(document, options, token) {
                if (token.isCancellationRequested) return [];
                const text = document.getText();
                const version = document.version;
                const formatted = await formatToml(text, options, document.eol);
                if (formatted === text || token.isCancellationRequested || document.isClosed || document.version !== version) return [];
                return [TextEdit.replace(new Range(document.positionAt(0), document.positionAt(text.length)), formatted)];
            },
        }),
    );

    workspace.textDocuments.forEach(scheduleValidation);
}
