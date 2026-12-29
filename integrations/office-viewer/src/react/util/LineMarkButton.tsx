import { useLayoutEffect, useRef } from 'react';
import { setupLineMarkButton } from '../../../resource/line-mark-button.mjs';
import { getConfigs } from './vscodeConfig';

export function LineMarkButton({ className = 'file-line-mark-tool', disabled = false }) {
    const ref = useRef<HTMLButtonElement>(null);
    useLayoutEffect(() => {
        setupLineMarkButton(ref.current, getConfigs()?.language);
    }, []);
    return <button ref={ref} type="button" className={className} disabled={disabled} />;
}
