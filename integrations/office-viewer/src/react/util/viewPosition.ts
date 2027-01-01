import { useLayoutEffect } from 'react';
import { positionStore, rememberScroll } from '../../../resource/view-position.mjs';
import { getConfigs } from './vscodeConfig';

export function position(slot = 'view') {
    const config = getConfigs();
    return positionStore(config?.documentCacheId, config?.route + ':' + slot);
}

// Some viewers create their scroll surface asynchronously after React mounts.
export function useScrollPosition(selector: string, ready: unknown, slot = 'scroll') {
    useLayoutEffect(() => {
        if (!ready) return;
        let dispose: (() => void) | undefined;
        const observer = new MutationObserver(attach);
        function attach() {
            const element = document.querySelector<HTMLElement>(selector);
            if (!element) return;
            observer.disconnect();
            dispose = rememberScroll(element, position(slot));
        }
        observer.observe(document.body, { childList: true, subtree: true });
        attach();
        return () => { observer.disconnect(); dispose?.(); };
    }, [selector, ready, slot]);
}
