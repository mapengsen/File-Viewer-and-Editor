import { ExtensionContext, languages } from 'vscode';

type LanguageProvidersModule = typeof import('../languageProviders');
let xmlFormattingProvider: InstanceType<LanguageProvidersModule['XmlDocumentFormattingEditProvider']> | undefined;
let xmlRangeFormattingProvider: InstanceType<LanguageProvidersModule['XmlDocumentRangeFormattingEditProvider']> | undefined;

function getLanguageProviders(): LanguageProvidersModule {
    return require('./languageProviders.js') as LanguageProvidersModule;
}

const documentSelector = [{ language: 'xml', scheme: '*' }];

export function activateXml(context: ExtensionContext): void {
    context.subscriptions.push(
        languages.registerDocumentFormattingEditProvider(documentSelector, {
            provideDocumentFormattingEdits(document, options, token) {
                xmlFormattingProvider ??= new (getLanguageProviders().XmlDocumentFormattingEditProvider)();
                return xmlFormattingProvider.provideDocumentFormattingEdits(document, options, token);
            },
        }),
        languages.registerDocumentRangeFormattingEditProvider(documentSelector, {
            provideDocumentRangeFormattingEdits(document, range, options, token) {
                xmlRangeFormattingProvider ??= new (getLanguageProviders().XmlDocumentRangeFormattingEditProvider)();
                return xmlRangeFormattingProvider.provideDocumentRangeFormattingEdits(document, range, options, token);
            },
        }),
    );
}
