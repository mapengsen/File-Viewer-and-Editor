const swatches = [
    '#000000', '#404040', '#666666', '#999999', '#b3b3b3', '#cccccc', '#ffffff',
    '#a00000', '#ff0000', '#ff9900', '#ffff00', '#00cc00', '#00cccc', '#3877d6',
    '#0000ff', '#8b00ff', '#ff00ff', '#e7b5a6', '#f4c7c3', '#fce5cd', '#fff2cc',
    '#d9ead3', '#d0e0e3', '#c9daf8', '#cfe2f3', '#d9d2e9', '#ead1dc', '#dd7e6b',
    '#ea9999', '#f9cb9c', '#ffe599', '#b6d7a8', '#a2c4c9', '#a4c2f4', '#9fc5e8',
    '#956fe7',
];

export function createColorControls(getEditor, language) {
    const zh = language?.toLowerCase().startsWith('zh');
    let closePalette;
    const open = (event, property, label) => {
        const button = event.currentTarget;
        const wasOpen = button.getAttribute('aria-expanded') === 'true';
        closePalette?.();
        if (wasOpen) return;
        const editor = getEditor();
        const selection = document.getSelection();
        const range = selection?.rangeCount ? selection.getRangeAt(0).cloneRange() : undefined;
        const editable = editor.vditor[editor.vditor.currentMode].element;
        if (!range || range.collapsed || !editable.contains(range.commonAncestorContainer)) {
            editor.tip(zh ? '请先选中要设置颜色的文字。' : 'Select the text you want to color first.');
            return;
        }

        const panel = document.createElement('div');
        panel.className = 'markdown-color-palette';
        panel.setAttribute('role', 'group');
        panel.setAttribute('aria-label', label);
        const preview = document.createElement('div');
        preview.className = 'markdown-color-preview';
        preview.textContent = selection.toString().trim().slice(0, 80);
        const grid = document.createElement('div');
        grid.className = 'markdown-color-swatches';
        const input = document.createElement('input');
        input.type = 'text';
        input.maxLength = 7;
        input.placeholder = '#RRGGBB';
        input.setAttribute('aria-label', label + ' (Hex)');
        input.spellcheck = false;

        const events = new AbortController();
        closePalette = () => {
            events.abort();
            button.setAttribute('aria-expanded', 'false');
            panel.remove();
            closePalette = undefined;
        };
        const apply = color => {
            closePalette();
            if (!editor.applyTextColor(range, property, color)) {
                editor.tip(zh ? '请选中可编辑的文字。' : 'Select editable text.');
            }
        };
        for (const color of swatches) {
            const swatch = document.createElement('button');
            swatch.type = 'button';
            swatch.title = color;
            swatch.setAttribute('aria-label', color);
            swatch.style.backgroundColor = color;
            swatch.addEventListener('pointerenter', () => preview.style.setProperty(property, color));
            swatch.addEventListener('click', () => apply(color));
            grid.append(swatch);
        }
        input.addEventListener('input', () => {
            const value = input.value.trim();
            if (/^#?[0-9a-f]{6}$/i.test(value)) apply('#' + value.replace(/^#/, ''));
        });
        panel.append(preview, grid, input);
        document.body.append(panel);
        const rect = button.getBoundingClientRect();
        panel.style.left = Math.max(6, Math.min(rect.left, window.innerWidth - panel.offsetWidth - 6)) + 'px';
        panel.style.top = (rect.bottom + 6) + 'px';
        button.setAttribute('aria-expanded', 'true');
        document.addEventListener('pointerdown', event => {
            if (!panel.contains(event.target) && !button.contains(event.target)) closePalette?.();
        }, {signal: events.signal});
        document.addEventListener('keydown', event => {
            if (event.key === 'Escape') closePalette?.();
        }, {signal: events.signal});
        window.addEventListener('resize', () => closePalette?.(), {signal: events.signal});
    };
    return [
        {name: 'font-color', property: 'color', label: zh ? '字体颜色' : 'Font color', icon: 'symbol-color'},
        {name: 'background-color', property: 'background-color', label: zh ? '文字背景色' : 'Text background color', icon: 'paintcan'},
    ].map(({name, property, label, icon}) => ({
        name,
        tip: label,
        icon: '<span class="codicon codicon-' + icon + '" aria-hidden="true"></span>',
        click: event => open(event, property, label),
    }));
}
