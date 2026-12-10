const swatches = [
    '#000000', '#404040', '#666666', '#999999', '#b3b3b3', '#cccccc', '#ffffff',
    '#a00000', '#ff0000', '#ff9900', '#ffff00', '#00cc00', '#00cccc', '#3877d6',
    '#0000ff', '#8b00ff', '#ff00ff', '#e7b5a6', '#f4c7c3', '#fce5cd', '#fff2cc',
    '#d9ead3', '#d0e0e3', '#c9daf8', '#cfe2f3', '#d9d2e9', '#ead1dc', '#dd7e6b',
    '#ea9999', '#f9cb9c', '#ffe599', '#b6d7a8', '#a2c4c9', '#a4c2f4', '#9fc5e8',
    '#956fe7',
];

const colorButtons = [
    {name: 'font-color', property: 'color', labels: ['Font color', '字体颜色'], icon: 'A', initial: '#3877d6'},
    {name: 'background-color', property: 'background-color', labels: ['Text background color', '文字背景色'], icon: '◆', initial: '#ffe599'},
];

const selectedRange = () => {
    const selection = document.getSelection();
    return selection?.rangeCount ? selection.getRangeAt(0).cloneRange() : undefined;
};

function displayedColor({ property, initial }, button, colors) {
    const selected = colors[property];
    if (property === 'color' && (!selected || selected === 'transparent')) {
        return button.dataset.lastColor || initial;
    }
    return selected || initial;
}

export function bindColorControls(editor) {
    const toolbar = editor.vditor.toolbar.element;
    const buttons = colorButtons.map(control => ({
        ...control, button: toolbar.querySelector('[data-type="' + control.name + '"]'),
    }));
    for (const {button} of buttons) {
        button.setAttribute('aria-expanded', 'false');
        button.addEventListener('mousedown', event => event.preventDefault());
    }
    toolbar.querySelector('[data-type="clear-formatting"]').addEventListener('mousedown', event => event.preventDefault());
    const redEditing = toolbar.querySelector('[data-type="red-editing"]');
    redEditing.setAttribute('aria-pressed', 'false');
    redEditing.addEventListener('mousedown', event => event.preventDefault());
    const update = () => {
        const colors = editor.getTextColors(selectedRange());
        for (const control of buttons) {
            control.button.style.setProperty('--mark-color', displayedColor(control, control.button, colors));
        }
    };
    document.addEventListener('selectionchange', update);
    update();
}

export function createColorControls(getEditor, language) {
    const zh = language?.toLowerCase().startsWith('zh');
    let closePalette;
    const open = (event, control, label) => {
        const button = event.currentTarget;
        const { property } = control;
        const wasOpen = button.getAttribute('aria-expanded') === 'true';
        closePalette?.();
        if (wasOpen) return;
        const editor = getEditor();
        const selection = document.getSelection();
        const range = selectedRange();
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
        const colors = editor.getTextColors(range);
        const currentColor = displayedColor(control, button, colors);
        const previewColor = property === 'color' ? currentColor : colors.color;
        if (previewColor) preview.style.color = previewColor;
        if (colors['background-color']) preview.style.backgroundColor = colors['background-color'];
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
            const value = color.toLowerCase();
            if (editor.getTextColors(range)[property] !== value && !editor.applyTextColor(range, property, value)) {
                editor.tip(zh ? '请选中可编辑的文字。' : 'Select editable text.');
                return;
            }
            if (property === 'color') {
                button.dataset.lastColor = value;
                button.style.setProperty('--mark-color', value);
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
            if (panel.contains(event.target) || button.contains(event.target)) return;
            if (property === 'color' && event.button === 0) {
                apply(currentColor);
            } else {
                closePalette();
            }
        }, {signal: events.signal});
        document.addEventListener('keydown', event => {
            if (event.key === 'Escape') closePalette?.();
        }, {signal: events.signal});
        window.addEventListener('resize', () => closePalette?.(), {signal: events.signal});
    };
    const controls = colorButtons.map(control => ({
        name: control.name,
        tip: control.labels[zh ? 1 : 0],
        icon: '<span class="markdown-color-icon" aria-hidden="true">' + control.icon + '</span>',
        click: event => open(event, control, control.labels[zh ? 1 : 0]),
    }));
    controls.push({
        name: 'clear-formatting',
        tip: zh ? '清除格式' : 'Clear formatting',
        icon: '<span aria-hidden="true">Clear</span>',
        click: () => {
            closePalette?.();
            const range = selectedRange();
            const editor = getEditor();
            if (!range || !editor.clearTextFormatting(range)) {
                editor.tip(zh ? '请先选中要清除格式的文字。' : 'Select the text you want to clear first.');
            }
        },
    });
    const editingMode = {
        name: 'red-editing',
        tip: zh ? '编辑模式' : 'Editing mode',
        icon: '<span class="codicon codicon-edit" aria-hidden="true"></span>',
        click: event => {
            closePalette?.();
            const button = event.currentTarget;
            const enabled = button.getAttribute('aria-pressed') !== 'true';
            getEditor().setRedEditing(enabled);
            button.setAttribute('aria-pressed', String(enabled));
        },
    };
    return { colors: controls, editingMode };
}
