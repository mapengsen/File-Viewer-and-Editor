import { ExtensionContext, languages } from 'vscode';

type LanguageProvidersModule = typeof import('../languageProviders');
let yamlSymbolProvider: InstanceType<LanguageProvidersModule['YamlDocumentSymbolProvider']> | undefined;
let yamlDefinitionProvider: InstanceType<LanguageProvidersModule['YamlDefinitionProvider']> | undefined;

function getLanguageProviders(): LanguageProvidersModule {
    return require('./languageProviders.js') as LanguageProvidersModule;
}

const documentSelector = [{ language: 'yaml', scheme: '*' }];

export function activateYaml(context: ExtensionContext): void {
    context.subscriptions.push(
        languages.registerDocumentSymbolProvider(documentSelector, {
            provideDocumentSymbols(document, token) {
                yamlSymbolProvider ??= new (getLanguageProviders().YamlDocumentSymbolProvider)();
                return yamlSymbolProvider.provideDocumentSymbols(document, token);
            },
        }),
        languages.registerDefinitionProvider(documentSelector, {
            provideDefinition(document, position, token) {
                yamlDefinitionProvider ??= new (getLanguageProviders().YamlDefinitionProvider)();
                return yamlDefinitionProvider.provideDefinition(document, position, token);
            },
        }),
    );
}
