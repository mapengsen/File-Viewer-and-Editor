import { useEffect } from 'react';
import { matchesShortcut } from '../../../resource/shortcuts.mjs';

export function isFindShortcut(event: KeyboardEvent) {
    return matchesShortcut(event, 'find', 'mod+f');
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
