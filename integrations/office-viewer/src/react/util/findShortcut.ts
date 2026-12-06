import { useEffect } from 'react';

export function isFindShortcut(event: KeyboardEvent) {
    return event.code === 'KeyF' && (event.ctrlKey || event.metaKey) &&
        !event.altKey && !event.shiftKey && !event.isComposing;
}

export function useFindShortcut(openFind: () => void) {
    useEffect(() => {
        const listener = (event: KeyboardEvent) => {
            if (!isFindShortcut(event)) return;
            event.preventDefault();
            event.stopPropagation();
            openFind();
        };
        document.addEventListener('keydown', listener, true);
        return () => document.removeEventListener('keydown', listener, true);
    }, [openFind]);
}
