import { getToolbar, bindShortcut, createContextMenu, } from "./util.js";
import { observeMarkdownImages, createMarkdownValueReader, restoreWorkspaceBaseUrls } from "./imagePath.js";
import { mapVscodeLanguageToVditorLang } from "./lang.js";
import { bindColorControls, createColorControls } from "./colorPalette.js";
import { bindMarkdownLineNumbers, createLineNumbersToolbarItem } from "./lineNumbers.js";
import { bindLinkErrors } from "./linkError.js";
import { bindLineMarks } from "../line-marks.mjs";
import { bindLineMarkTooltip, lineMarkIcon, lineMarkLabel, requestMark } from "../line-mark-button.mjs";
import { matchesShortcut } from "../shortcuts.mjs";

window.fileEditorMatchesShortcut = matchesShortcut;

const openMarkdown = async (md) => {
  const { content, rootPath, workspaceBaseUrl, documentCacheId, pendingFragment, shouldRestoreFocus, config, fileName } = md;
  window.__officeMarkdownFileName = fileName || 'Note';
  const {
    language, isWeb, isDev, markdown,
    editMode, editorTheme, codeMirrorTheme, mermaidTheme
  } = config;
  if (isWeb) {
    document.body.classList.add('is-web')
  }
  let editor;
  let lineNumbersController;
  const showLineNumbersDefault = config.showLineNumbers !== false;
  const getMarkdownValue = createMarkdownValueReader(() => editor, workspaceBaseUrl);
  editor = new Vditor('vditor', {
    value: content,
    cdn: rootPath,
    preventMacOptionKey: config.preventMacOptionKey !== false,
    height: '100%',
    outline: {
      position: 'left',
    },
    cache: {
      enable: false,
      id: documentCacheId,
      focusHost: 'vscode',
    },
    mode: editMode,
    editorTheme,
    codeMirrorTheme,
    mermaidTheme,
    lang: mapVscodeLanguageToVditorLang(language),
    tab: '\t',
    toolbar: getToolbar({
      ...createColorControls(() => editor, language),
      lineMark: { name: 'line-mark', tip: lineMarkLabel(language), icon: lineMarkIcon, click: requestMark },
      lineNumbers: createLineNumbersToolbarItem(() => lineNumbersController, language),
    }),
    onAboutOpen: () => handler.emit('openAbout'),

    onLinkClick(payload, event) {
      const isCompose = event.metaKey || event.ctrlKey;
      // Only web URLs get single-click navigation. Keep local files, images,
      // wiki links and in-document anchors on their existing editing gestures.
      const rawHref = payload.element?.getAttribute("href") ?? payload.href;
      if (payload.type === "link" && payload.element?.tagName !== "IMG" &&
          payload.action === event.type && /^https?:\/\//i.test(rawHref)) {
        event.preventDefault();
        if (payload.action !== "click" || event.button !== 0 || event.detail > 1 ||
            event.shiftKey || event.altKey || !window.getSelection()?.isCollapsed) return;
      } else if (payload.action !== "dblclick" && !(payload.action === "click" && isCompose)) {
        return;
      }
      if (payload.type === "footnote-ref") {
        editor.scrollToBlock(`footnote:${payload.href}`);
        return;
      }
      if (payload.href?.startsWith("#")) {
        editor.scrollToBlock(payload.href);
        return;
      }
      let uri = payload.href;
      if (payload.type === "wikilink" || payload.type === "wikilink-embed") {
        const hashIndex = uri.indexOf("#");
        const page = hashIndex < 0 ? uri : uri.slice(0, hashIndex);
        const fragment = hashIndex < 0 ? "" : uri.slice(hashIndex + 1);
        if (!page && fragment) {
          editor.scrollToBlock(fragment);
          return;
        }
        uri = `wiki:${payload.href}`;
      }
      handler.emit("openLink", uri);
    },
    debugger: isDev,
    wysiwygInputPerf: isDev && false,
    changeEditorTheme(theme) {
      handler.emit('editorTheme', theme)
    },
    changeCodeTheme(theme) {
      handler.emit('codeMirrorTheme', theme)
    },
    changeMermaidTheme(theme) {
      handler.emit('mermaidTheme', theme)
    },
    changeEditMode(mode) {
      handler.emit('editMode', mode)
    },
    changePasteFormat(mode) {
      handler.emit('pasteFormat', mode)
    },
    onSettingsChange(settings) {
      handler.emit('syncViewerSettings', settings)
    },
    onEditSettings() {
      handler.emit('editViewerSettings', editor.exportViewerSettings())
    },
    input(content) {
      const text = restoreWorkspaceBaseUrls(content, workspaceBaseUrl);
      lineNumbersController?.setSource(text);
      handler.emit("save", text);
    },
    upload: {
      url: '/image',
      accept: 'image/*',
      handler(files) {
        const file = files[0];
        const ext = file.name.split('.').pop()?.toLowerCase() || 'png';
        let reader = new FileReader();
        reader.readAsBinaryString(file);
        reader.onloadend = () => {
          handler.emit("img", { data: reader.result, ext })
        };
      }
    },
    onTelemetry(event, properties) {

    },
    preview: {
      math: {
        macros: markdown?.math?.macros ?? {},
      },
    },
    after() {
      document.getElementById('fve-first-frame')?.remove();
      bindLinkErrors(handler, editor);
      bindColorControls(editor);
      lineNumbersController = bindMarkdownLineNumbers({
        editor,
        source: content,
        onActiveLine: line => handler.emit('activeLine', line),
        initialEnabled: showLineNumbersDefault,
        language,
        onToggle: (enabled) => handler.emit('showLineNumbers', enabled),
      });
      const view = editor.vditor;
      bindLineMarkTooltip(view.toolbar.element.querySelector('[data-type="line-mark"]'), language);
      bindLineMarks({
        activeRoot: () => view[view.currentMode]?.element,
        observe: [view.wysiwyg.element, view.ir.element],
        cacheId: documentCacheId,
        onMarkedRows: lineNumbersController.setMarkedRows,
      });
      document.addEventListener('keydown', event => {
        const replace = matchesShortcut(event, 'replace', 'mod+r');
        if (replace || matchesShortcut(event, 'find', 'mod+f')) {
          event.preventDefault();
          event.stopPropagation();
          editor.openFind(replace);
        }
      }, true);
      const { viewerSettings } = md;
      const refreshImages = observeMarkdownImages(document.getElementById('vditor'), workspaceBaseUrl, handler);
      handler.on('refreshMarkdown', text => {
        // An edit may still be in the webview's input debounce window.
        if (!editor.isDirty() && !document.querySelector('.cm-editor.cm-focused')) {
          const root = view[view.currentMode].element;
          const top = root.scrollTop;
          lineNumbersController.setSource(text);
          editor.setValue(text);
          root.scrollTop = top;
        }
        refreshImages();
      });
      if (config.pasteFormat) {
        editor.setPasteFormat(config.pasteFormat);
      }
      if (viewerSettings?.enabled) {
        editor.setViewerSettingsSyncEnabled(true);
        if (viewerSettings.settings) {
          editor.applyViewerSettings(viewerSettings.settings);
        }
      }
      handler.on('viewerSettingsSync', ({ enabled }) => {
        editor.setViewerSettingsSyncEnabled(!!enabled);
      });
      handler.on('viewerSettings', (settings) => {
        editor.applyViewerSettings(settings);
      });
      handler.on('markdownConfig', (update) => {
        if (Object.prototype.hasOwnProperty.call(update, 'preventMacOptionKey')) {
          editor.vditor.options.preventMacOptionKey = update.preventMacOptionKey !== false;
        }
        if (update.editorTheme !== undefined) {
          editor.setEditorTheme(update.editorTheme);
        }
        if (update.codeMirrorTheme !== undefined) {
          Vditor.setCodeTheme(update.codeMirrorTheme, editor.vditor?.element);
        }
        if (update.mermaidTheme !== undefined) {
          editor.setMermaidTheme(update.mermaidTheme);
        }
        if (update.editMode !== undefined) {
          editor.switchEditMode(update.editMode);
        }
        if (update.showLineNumbers !== undefined) {
          lineNumbersController?.setEnabled(update.showLineNumbers !== false);
        }
        if (update.pasteFormat !== undefined) {
          editor.setPasteFormat(update.pasteFormat);
        }
      });
      handler.on("update", content => {
        if (document.querySelector("[data-type='yaml-front-matter'].vditor-code-block--cm .cm-editor.cm-focused")) {
          return;
        }
        lineNumbersController.setSource(content);
        if (getMarkdownValue() === content) {
          return;
        }
        editor.setValue(content);
        editor.markSaved();
      })
      handler.on("insertImageMarkdown", (markdown) => {
        editor.insertMarkdown(markdown);
      })
      handler.on("gotoBlock", (fragment) => {
        if (fragment) {
          editor.scrollToBlock(fragment);
        }
      })

      editor.restoreDocumentSession(true, !!shouldRestoreFocus)
      if (pendingFragment) {
        editor.scrollToBlock(pendingFragment);
      }
      const flushBeforeHide = () => editor.flushPendingInput?.();
      window.addEventListener("pagehide", flushBeforeHide);
      document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "hidden") flushBeforeHide();
      });
    }
  })
  bindShortcut(handler, editor, workspaceBaseUrl, text => lineNumbersController?.setSource(text));
  createContextMenu(editor)
};

handler.on("open", openMarkdown);

const initialPayloadElement = document.getElementById("vditor-initial-payload");
const initialPayloadRaw = initialPayloadElement?.textContent?.trim();
if (initialPayloadRaw && initialPayloadRaw !== "{{initialOpenPayload}}") {
  initialPayloadElement.remove();
  try {
    const initialPayload = JSON.parse(initialPayloadRaw);
    void openMarkdown(initialPayload);
    handler.emit("ready");
  } catch {
    handler.emit("init");
  }
} else {
  handler.emit("init");
}
