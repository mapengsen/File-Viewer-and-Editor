import { Constants } from "../constants";
import { isInsideCodeBlockChrome, isInsideCodeMirror, isPlantumlRenderImage } from "../codeBlock/codeMirrorManager";
import { flushPendingIRProcess, processHeading } from "../ir/process";
import { processKeydown as irProcessKeydown } from "../ir/processKeydown";
import { getMarkdown } from "../markdown/getMarkdown";
import { previewImage } from "../preview/image";
import { setEditMode } from "../toolbar/EditMode";
import { hidePanel } from "../toolbar/setToolbar";
import { afterRenderEvent, flushPendingAfterRender, handlerHistoryEvent } from "../wysiwyg/afterRenderEvent";
import { exitLinkPopoverToElement, hideLinkPopover } from "../wysiwyg/highlightToolbarWYSIWYG";
import { processKeydown } from "../wysiwyg/processKeydown";
import { removeHeading, setHeading } from "../wysiwyg/setHeading";
import { getEventName } from "./compatibility";
import { hasShortcutOverride, headingLevelForShortcut, matchesShortcut } from "../../../../resource/shortcuts.mjs";
import { shouldBlockMacOptionSymbol } from "./macOptionSymbol";
import { copyTextCutBlock, removeTextCutBlock, resolveTextCutBlock } from "./cutEmptySelection";
import { execAfterRender, paste } from "./fixBrowserBehavior";
import { insertPastedCode } from "./processCode";
import { getSelectText } from "./getSelectText";
import { hasClosestByAttribute, hasClosestByMatchTag } from "./hasClosest";
import { matchHotKey } from "./hotKey";
import { getEditorRange } from "./selection";
import { saveCacheFocus } from "./cacheFocus";
import { clearActiveHeadingMarker } from "./updateActiveHeadingMarker";
import { handleAutoSymbolPair } from "./autoSymbol";
import { handleVscodeShortcut } from "./vscodeShortcut";
import {
    EDITOR_FONT_SIZE_DEFAULT,
    EDITOR_FONT_SIZE_KEY,
    FONT_SIZE_MAX,
    FONT_SIZE_MIN,
    getGlobalLocalStorageSetting,
    setGlobalLocalStorageSetting,
} from "./globalLocalStorageSettings";

const toolbarShortcuts: Record<string, string> = {
    headings: "headingMenu", bold: "bold", italic: "italic", strike: "strike", link: "link",
    list: "bulletList", "ordered-list": "orderedList", check: "checklist",
    quote: "quote", code: "codeBlock", "inline-code": "inlineCode", table: "table", undo: "undo", redo: "redo",
};

function matchesToolbarShortcut(item: IMenuItem, event: KeyboardEvent) {
    const action = toolbarShortcuts[item.name];
    return action && hasShortcutOverride(action)
        ? matchesShortcut(event, action)
        : !!item.hotkey && matchHotKey(item.hotkey, event);
}

const markImageLoading = (img: HTMLImageElement) => {
    if (img.complete && img.naturalWidth > 0) {
        return;
    }
    img.setAttribute("data-loading", "");
    const clear = () => img.removeAttribute("data-loading");
    img.addEventListener("load", clear, { once: true });
    img.addEventListener("error", clear, { once: true });
};

const parsePxValue = (value: string): number | undefined => {
    const match = value.trim().match(/^(\d+(?:\.\d+)?)px$/i);
    if (!match) {
        return undefined;
    }
    const parsed = Number(match[1]);
    return Number.isFinite(parsed) ? parsed : undefined;
};

const resolveCurrentEditorFontSize = (vditor: IVditor): number => {
    const stored = getGlobalLocalStorageSetting<number>(EDITOR_FONT_SIZE_KEY);
    if (stored !== undefined) {
        return stored;
    }

    const content = vditor.element.querySelector<HTMLElement>(".vditor-ir")
        || vditor.element.querySelector<HTMLElement>(".vditor-wysiwyg")
        || vditor.element;
    return parsePxValue(getComputedStyle(vditor.element).getPropertyValue("--editor-font-size"))
        ?? parsePxValue(getComputedStyle(content).fontSize)
        ?? EDITOR_FONT_SIZE_DEFAULT;
};

const WHEEL_FONT_SIZE_THROTTLE_MS = 250;

export const wheelZoomFontSizeEvent = (vditor: IVditor, editorElement: HTMLElement) => {
    let lastAppliedAt = 0;

    editorElement.addEventListener("wheel", (event: WheelEvent) => {
        if (!event.ctrlKey && !event.metaKey) {
            return;
        }

        event.preventDefault();

        const now = Date.now();
        if (now - lastAppliedAt < WHEEL_FONT_SIZE_THROTTLE_MS) {
            return;
        }

        const direction = event.deltaY > 0 ? -1 : 1;
        if (direction === 0) {
            return;
        }

        const current = resolveCurrentEditorFontSize(vditor);
        const next = Math.min(FONT_SIZE_MAX, Math.max(FONT_SIZE_MIN, current + direction));
        if (next === current) {
            return;
        }

        setGlobalLocalStorageSetting(EDITOR_FONT_SIZE_KEY, next);
        vditor.element.style.setProperty("--editor-font-size", `${next}px`);
        lastAppliedAt = now;
    }, { passive: false });
};

export const bindImageLoadingState = (editorElement: HTMLElement) => {
    editorElement.querySelectorAll<HTMLImageElement>("img").forEach(markImageLoading);

    const observer = new MutationObserver((mutations) => {
        for (const mutation of mutations) {
            mutation.addedNodes.forEach((node) => {
                if (node.nodeType !== Node.ELEMENT_NODE) {
                    return;
                }
                const el = node as HTMLElement;
                if (el.tagName === "IMG") {
                    markImageLoading(el as HTMLImageElement);
                } else {
                    el.querySelectorAll<HTMLImageElement>("img").forEach(markImageLoading);
                }
            });
        }
    });
    observer.observe(editorElement, { childList: true, subtree: true });
};

export const focusEvent = (vditor: IVditor, editorElement: HTMLElement) => {
    editorElement.addEventListener("focus", () => {
        if (vditor.options.focus) {
            vditor.options.focus(getMarkdown(vditor));
        }
        hidePanel(vditor, ["subToolbar", "hint"]);
    });
};

export const dblclickEvent = (vditor: IVditor, editorElement: HTMLElement) => {
    editorElement.addEventListener("dblclick", (event: MouseEvent & { target: HTMLElement }) => {
        if (event.target.tagName === "IMG" && !isPlantumlRenderImage(event.target)) {
            previewImage(event.target as HTMLImageElement, {
                vditor,
                lang: vditor.options.lang,
                theme: vditor.options.theme,
            });
        }
    });
};

export const blurEvent = (vditor: IVditor, editorElement: HTMLElement) => {
    editorElement.addEventListener("blur", (event: FocusEvent) => {
        if (vditor.currentMode === "ir") {
            const expandElement = vditor.ir.element.querySelector(".vditor-ir__node--expand");
            if (expandElement) {
                expandElement.classList.remove("vditor-ir__node--expand");
            }
        }
        if (vditor.currentMode === "wysiwyg" || vditor.currentMode === "ir") {
            clearTimeout(vditor[vditor.currentMode].hlToolbarTimeoutId);
        }
        clearActiveHeadingMarker(vditor);
        const relatedTarget = event.relatedTarget as HTMLElement | null;
        if (relatedTarget?.closest(".vditor-ai-dialog-overlay")) {
            return;
        }
        if (!relatedTarget || (!isInsideCodeMirror(relatedTarget) && !isInsideCodeBlockChrome(relatedTarget))) {
            vditor[vditor.currentMode].range = getEditorRange(vditor);
            saveCacheFocus(vditor);
        }
        flushPendingAfterRender(vditor);
        flushPendingIRProcess(vditor);
        if (vditor.options.blur) {
            vditor.options.blur(getMarkdown(vditor));
        }
    });
};

export const dropEvent = (vditor: IVditor, editorElement: HTMLElement) => {
    editorElement.addEventListener("dragstart", (event) => {
        // 选中编辑器中的文字进行拖拽
        event.dataTransfer.setData(Constants.DROP_EDITOR, Constants.DROP_EDITOR);
    });
    editorElement.addEventListener("drop",
        (event: ClipboardEvent & { dataTransfer?: DataTransfer, target: HTMLElement }) => {
            if (event.dataTransfer.getData(Constants.DROP_EDITOR)) {
                // 编辑器内选中文字拖拽
                execAfterRender(vditor);
            } else if (event.dataTransfer.types.includes("Files") || event.dataTransfer.types.includes("text/html")) {
                // 外部文件拖入编辑器中或者编辑器内选中文字拖拽
                paste(vditor, event, {
                    pasteCode: (code: string) => {
                        insertPastedCode(vditor, code);
                    },
                });
            }
        });
};

export const copyEvent =
    (vditor: IVditor, editorElement: HTMLElement, copy: (event: ClipboardEvent, vditor: IVditor, isCut?: boolean) => void) => {
        editorElement.addEventListener("copy", (event: ClipboardEvent) => copy(event, vditor, false));
    };

export const cutEvent =
    (vditor: IVditor, editorElement: HTMLElement, copy: (event: ClipboardEvent, vditor: IVditor, isCut?: boolean) => void) => {
        editorElement.addEventListener("cut", (event: ClipboardEvent) => {
            const cutBlock = resolveTextCutBlock(event);
            if (cutBlock && copyTextCutBlock(event, vditor, cutBlock)) {
                removeTextCutBlock(vditor, cutBlock);
                return;
            }
            copy(event, vditor, true);
            document.execCommand("delete");
        });
    };

export const macOptionSymbolEvent = (vditor: IVditor) => {
    vditor.element.addEventListener("keydown", (event: KeyboardEvent) => {
        if (vditor.options.preventMacOptionKey === false) {
            return;
        }
        if (!shouldBlockMacOptionSymbol(event)) {
            return;
        }
        event.preventDefault();
    }, true);
};

export const hotkeyEvent = (vditor: IVditor, editorElement: HTMLElement) => {
    editorElement.addEventListener("keydown", (event: KeyboardEvent & { target: HTMLElement }) => {
        if (isInsideCodeBlockChrome(event.target)) {
            return;
        }
        if (vditor.currentMode === "wysiwyg" || vditor.currentMode === "ir") {
            handleAutoSymbolPair(event);
        }
        // hint: 上下选择
        if (vditor.options.hint.extend.length > 0 &&
            vditor.hint.select(event, vditor)) {
            return;
        }

        if (handleVscodeShortcut(vditor, event)) {
            return;
        }

        if (vditor.currentMode === "wysiwyg") {
            if (processKeydown(vditor, event)) {
                event.stopPropagation()
                return;
            }
        } else if (vditor.currentMode === "ir") {
            if (irProcessKeydown(vditor, event)) {
                return;
            }
        }

        if (handlerHistoryEvent(event, vditor))
            return;

        if (vditor.options.ctrlEnter && matchHotKey("⌘Enter", event)) {
            vditor.options.ctrlEnter(getMarkdown(vditor));
            event.preventDefault();
            return;
        }

        // undo
        if (matchesShortcut(event, 'undo', 'mod+z') && !vditor.toolbar.elements.undo) {
            vditor.undo.undo(vditor);
            event.preventDefault();
            return;
        }

        // redo
        if (matchesShortcut(event, 'redo', 'mod+y') && !vditor.toolbar.elements.redo) {
            vditor.undo.redo(vditor);
            event.preventDefault();
            return;
        }

        // esc
        if (event.key === "Escape") {
            if (vditor.hint.element.style.display === "block") {
                vditor.hint.element.style.display = "none";
            } else if (vditor.currentMode === "wysiwyg"
                && vditor.wysiwyg.popover.style.display === "block"
                && (vditor.wysiwyg.popover.classList.contains("vditor-panel--link")
                    || vditor.wysiwyg.popover.classList.contains("vditor-panel--link-ref")
                    || vditor.wysiwyg.popover.classList.contains("vditor-panel--image"))) {
                const sourceElement = (vditor.wysiwyg.popover as { _sourceElement?: HTMLElement })._sourceElement;
                if (sourceElement) {
                    exitLinkPopoverToElement(vditor, sourceElement);
                } else {
                    hideLinkPopover(vditor);
                }
            } else if (vditor.options.esc && !event.isComposing) {
                vditor.options.esc(getMarkdown(vditor));
            }
            event.preventDefault();
            return;
        }

        // h1 - h6 hotkey
        const heading = headingLevelForShortcut(event, 'mod+alt');
        if (heading) {
            if (vditor.currentMode === "wysiwyg") {
                const tagName = "H" + heading;
                if (hasClosestByMatchTag(getSelection().getRangeAt(0).startContainer, tagName)) {
                    removeHeading(vditor);
                } else {
                    setHeading(vditor, tagName);
                }
                afterRenderEvent(vditor);
            } else if (vditor.currentMode === "ir") {
                processHeading(vditor, "#".repeat(heading) + " ");
            }
            event.preventDefault();
            return true;
        }

        // toggle edit mode
        const visualMode = matchesShortcut(event, 'markdownVisualMode', 'mod+alt+7');
        if (visualMode || matchesShortcut(event, 'markdownInstantMode', 'mod+alt+8')) {
            if (visualMode) {
                setEditMode(vditor, "wysiwyg", event);
            } else if (event.code === "Digit8") {
                setEditMode(vditor, "ir", event);
            }
            return true;
        }

        // toolbar action
        const item = vditor.options.toolbar.flatMap(item => item.toolbar || [item])
            .find(item => matchesToolbarShortcut(item, event));
        if (item) {
            vditor.toolbar.elements[item.name].children[0].dispatchEvent(new CustomEvent(getEventName()));
            event.preventDefault();
            event.stopPropagation();
        }
    });
};

export const selectEvent = (vditor: IVditor, editorElement: HTMLElement) => {
    editorElement.addEventListener("selectstart", (event: Event & { target: HTMLElement }) => {
        if (isInsideCodeMirror(event.target) || isInsideCodeBlockChrome(event.target)) {
            return;
        }
        editorElement.onmouseup = () => {
            setTimeout(() => { // 鼠标放开后 range 没有即时更新
                const selectText = getSelectText(vditor[vditor.currentMode].element);
                if (selectText.trim()) {
                    if (vditor.options.select) {
                        vditor.options.select(selectText);
                    }
                }
            });
        };
    });
};
