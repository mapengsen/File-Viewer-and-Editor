import { matchesShortcut } from '../../../resource/shortcuts.mjs';
import { getConfigs } from './vscodeConfig';
export { matchesShortcut };

const vscode = window['acquireVsCodeApi']?.();
export { vscode as vscodeApi };
const postMessage = (message) => { if (vscode) { vscode.postMessage(message) } }

const DARK_MODE_KEY = 'office-dark-mode';

export function loadDarkMode(): boolean {
    const state = vscode?.getState?.() as { darkMode?: boolean } | undefined;
    if (state?.darkMode !== undefined) {
        return state.darkMode;
    }
    try {
        return localStorage.getItem(DARK_MODE_KEY) === '1';
    } catch {
        return false;
    }
}

export function saveDarkMode(dark: boolean) {
    try {
        localStorage.setItem(DARK_MODE_KEY, dark ? '1' : '0');
    } catch { }
    if (vscode?.setState) {
        const prev = (vscode.getState?.() ?? {}) as Record<string, unknown>;
        vscode.setState({ ...prev, darkMode: dark });
    }
}

export function applyDarkMode(dark: boolean) {
    document.body.classList.toggle('office-dark', dark);
    saveDarkMode(dark);
}

const events = {}
function receive({ data }) {
    if (!data)
        return;
    if (events[data.type]) {
        const handled = events[data.type](data.content);
        const preview = document.getElementById('fve-first-frame');
        if (preview && ['open', 'data'].includes(data.type)) {
            const done = () => requestAnimationFrame(() => requestAnimationFrame(() => preview.remove()));
            void Promise.resolve(handled).then(done, done);
        }
    }
}
window.addEventListener('message', receive)
const isMac = navigator.userAgent.includes('Mac OS');
window.addEventListener('keydown', e => {
    if (isMac && isCompose(e) && (e.altKey || e.code == 'KeyW')) {
        e.preventDefault()
    }
}, isMac ? true : undefined)

let initialMessagesConsumed = false;

const getVscodeEvent = () => {
    return {
        on(event: string, data) {
            events[event] = data
            return this;
        },
        emit(event: string, data?: any) {
            if ((event === 'init' || event === 'images') && !initialMessagesConsumed) {
                const initialMessages = getConfigs()?.initialMessages;
                if (Array.isArray(initialMessages) && initialMessages.length > 0 && (event === 'images') === (initialMessages[0]?.type === 'images')) {
                    initialMessagesConsumed = true;
                    // A gallery still needs to activate its file watcher when its
                    // initial listing was embedded in the webview.
                    postMessage(event === 'images'
                        ? { type: event, content: { initialPayloadConsumed: true } }
                        : { type: 'fileEditorShortcutsReady' });
                    queueMicrotask(() => {
                        for (const msg of initialMessages) {
                            // Match regular host delivery, including views such as
                            // TOML that subscribe directly to window messages.
                            if (msg) window.dispatchEvent(new MessageEvent('message', { data: msg }));
                        }
                    });
                    return;
                }
            }
            postMessage({ type: event, content: data })
        }
    }
}
export const handler = getVscodeEvent();

export function notificationsEnabled(): boolean {
    return document.documentElement.hasAttribute('data-file-editor-notifications');
}

export function isCompose(e) {
    return e.metaKey || e.ctrlKey;
}

window.addEventListener('keydown', e => {
    if (matchesShortcut(e, 'developerTools', 'f12')) handler.emit('developerTool')
    else if ((isCompose(e) && e.code == 'KeyV')) e.preventDefault()  // vscode的bug, hebrew(希伯来语)键盘会粘贴两次
})
