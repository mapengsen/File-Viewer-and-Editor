import { ExtensionContext, env } from 'vscode';
import { readExtensionText } from '../extensionResource';

interface LanguagePack {
    [key: string]: string;
}

interface LocalizeOptions {
    locale?: string;
}

const DEFAULT_NLS_FILE = 'package.nls.json';

class Localize {
    private readonly options: LocalizeOptions;
    private bundle: LanguagePack = {};

    constructor(options: LocalizeOptions = {}) {
        this.options = options;
    }

    localize(key: string, ...args: string[]): string {
        const message = this.bundle[key] || key;
        return this.format(message, args);
    }

    async init(context: ExtensionContext): Promise<void> {
        this.bundle = await this.resolveLanguagePack(context);
    }

    private format(message: string, args: string[] = []): string {
        if (args.length === 0) {
            return message;
        }
        return message.replace(/\$(\d+)/g, (match, rest) => {
            const index = parseInt(rest[0], 10) - 1;
            return args[index] ?? match;
        });
    }

    private async resolveLanguagePack(context: ExtensionContext): Promise<LanguagePack> {
        const read = (file: string) => readExtensionText(context, file).then(text => JSON.parse(text) as LanguagePack);
        // Try the locale and the default together. A missing pack needs no separate stat.
        const local = async () => {
            let locale = this.options.locale?.toLowerCase();
            while (locale && locale !== 'en') {
                try {
                    return await read('package.nls.' + locale + '.json');
                } catch {
                    const split = locale.lastIndexOf('-');
                    if (split < 0) break;
                    locale = locale.slice(0, split);
                }
            }
            return {};
        };
        const [fallback, translated] = await Promise.all([read(DEFAULT_NLS_FILE).catch(() => ({})), local()]);
        return { ...fallback, ...translated };
    }
}

const instance = new Localize({ locale: env.language });

export async function initI18n(context: ExtensionContext): Promise<void> {
    await instance.init(context);
}

export function localize(key: string, ...args: string[]): string {
    return instance.localize(key, ...args);
}
