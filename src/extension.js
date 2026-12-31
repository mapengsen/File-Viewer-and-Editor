const vscode = require('vscode');
const { notify } = require('./notifications');
const path = require('node:path');
const { randomBytes } = require('node:crypto');
const { escapeAttribute } = require('./html');
const { registerPowerPoint } = require('./powerpoint');
const { registerFileIntegrations } = require('./integrations');
const { bindShortcutSettings } = require('./shortcut-settings');
const { bindRefresh, refreshFile, activeWebviewUri, takeTextPreview, withFirstFrame } = require('./file-refresh');
const { prepareRestoredTabs } = require('./startup');
const { registerExplorerAutoReveal } = require('./explorer-auto-reveal');
const { registerExplorerLocate } = require('./explorer-locate');
const defaultHtmlZoom = 85;
const defaultOutlineDepth = 3;
const outlineDepths = [6, 1, 2, 3, 4];
const outlineDepthKey = 'htmlDesign.outlineDepth';

function escapeJsonForScript(json) {
  return json
    .replace(/&/g, '\\u0026')
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

async function activate(context) {
  registerExplorerAutoReveal(vscode, context);
  registerExplorerLocate(vscode, context, activeWebviewUri);
  const preload = prepareRestoredTabs(vscode, context);
  context.subscriptions.push(vscode.commands.registerCommand('fileEditor.configureShortcuts', () =>
    vscode.commands.executeCommand('workbench.action.openSettings', '@id:fileEditor.shortcuts')));
  context.subscriptions.push(vscode.commands.registerCommand('fileEditor.refresh', refreshFile));
  registerPowerPoint(context);
  context.subscriptions.push(vscode.window.registerCustomEditorProvider('fileEditor.html', {
    resolveCustomTextEditor(document, panel) {
      openDesign(context, document, panel);
    }
  }, { webviewOptions: { retainContextWhenHidden: true } }));
  const panels = new Map();
  context.subscriptions.push(vscode.commands.registerCommand('htmlDesign.open', async () => {
    const document = vscode.window.activeTextEditor?.document;
    if (document?.languageId !== 'html') {
      notify.info('Open an HTML file to use Design View.');
      return;
    }
    const key = document.uri.toString();
    if (panels.has(key)) {
      panels.get(key).reveal();
      return;
    }
    const panel = openDesign(context, document);
    panels.set(key, panel);
    panel.onDidDispose(() => panels.delete(key));
    await vscode.commands.executeCommand('workbench.action.toggleMaximizeEditorGroup');
  }));
  context.subscriptions.push({ dispose: () => panels.forEach(panel => panel.dispose()) });
  await registerFileIntegrations(context);
  preload();
}

function openDesign(context, initialDocument, panel) {
  const { parseSource } = require('../out/html');
  const uri = initialDocument.uri;
  const uriKey = uri.toString();
  const filename = path.posix.basename(uri.path) || initialDocument.fileName;
  const directory = initialDocument.isUntitled ? undefined : vscode.Uri.joinPath(uri, '..');
  const workspace = vscode.workspace.getWorkspaceFolder(uri)?.uri;
  const scrollPositionKey = directory && 'htmlDesign.scrollPosition:' + uriKey;
  const media = vscode.Uri.joinPath(context.extensionUri, 'media');
  const lineMarks = vscode.Uri.joinPath(context.extensionUri, 'integrations', 'office-viewer', 'resource');
  const markdown = vscode.Uri.joinPath(context.extensionUri, 'node_modules', 'markdown-it', 'dist', 'browser');
  const webviewOptions = { enableScripts: true, localResourceRoots: [media, markdown, lineMarks, directory, workspace].filter(Boolean) };
  if (panel) panel.webview.options = webviewOptions;
  else panel = vscode.window.createWebviewPanel('htmlDesign', 'Design · ' + filename, vscode.ViewColumn.Beside,
    { ...webviewOptions, retainContextWhenHidden: true });
  const webview = panel.webview;
  bindShortcutSettings(panel, uri);
  const baseUrl = directory ? webview.asWebviewUri(directory).toString().replace(/\/$/, '') + '/' : undefined;
  const documentUrl = directory ? webview.asWebviewUri(uri).toString() : undefined;
  const config = () => vscode.workspace.getConfiguration('htmlDesign', uri).get('syncDelay', 300);
  const post = message => webview.postMessage(message);
  let active = true;
  let expectedWrite = false;
  let ready = false;
  let refreshTimer;
  let scrollSaveTimer;
  let pendingScrollPosition;

  async function documentNow() {
    return vscode.workspace.textDocuments.find(item => item.uri.toString() === uriKey) ||
      vscode.workspace.openTextDocument(uri);
  }

  function buildDocumentMessage(document, type = 'snapshot', scrollPosition, preparedHtml) {
    return {
      type, version: document.version, html: preparedHtml ?? parseSource(document.getText()),
      baseUrl, documentUrl, filename, delay: config(), scrollPosition
    };
  }

  function sendDocument(document, type = 'snapshot', scrollPosition, preparedHtml) {
    return post(buildDocumentMessage(document, type, scrollPosition));
  }

  bindRefresh(panel, uri, async current => {
    const document = await documentNow();
    if (!current() || expectedWrite) return false;
    return sendDocument(document, 'refresh');
  });

  function saveScrollPosition() {
    clearTimeout(scrollSaveTimer);
    scrollSaveTimer = undefined;
    const position = pendingScrollPosition;
    pendingScrollPosition = undefined;
    if (!position) return;
    const saved = context.globalState.get(scrollPositionKey);
    if (saved?.x === position.x && saved.y === position.y) return;
    void context.globalState.update(scrollPositionKey, position).then(undefined, error => {
      console.error('Could not save the HTML scroll position', error);
    });
  }

  function refreshSource() {
    clearTimeout(refreshTimer);
    if (!ready || !panel.visible) return;
    // Editors and file writers can deliver several intermediate changes in quick succession.
    refreshTimer = setTimeout(async () => {
      try {
        const document = await documentNow();
        if (active && panel.visible && !expectedWrite) await sendDocument(document);
      } catch (error) {
        if (active) void notify.error('HTML Editor: ' + error.message);
      }
    }, 120);
  }

  const subscriptions = [
    vscode.workspace.onDidChangeTextDocument(event => {
      if (event.document.uri.toString() !== uriKey || !event.contentChanges.length) return;
      // A single workspace edit may emit intermediate document changes.
      if (expectedWrite) return;
      refreshSource();
    }),
    panel.onDidChangeViewState(refreshSource),
    vscode.workspace.onDidChangeConfiguration(event => {
      if (event.affectsConfiguration('htmlDesign.syncDelay', uri)) void post({ type: 'config', delay: config() });
    }),
    webview.onDidReceiveMessage(async message => {
      try {
        if (message.type === 'ready' || message.type === 'reload') {
          clearTimeout(refreshTimer);
          const document = await documentNow();
          const position = message.type === 'ready' && scrollPositionKey
            ? pendingScrollPosition ?? context.globalState.get(scrollPositionKey)
            : undefined;
          const snapshot = sendDocument(document, message.type === 'reload' ? 'reload' : 'snapshot', position);
          ready = true;
          await snapshot;
        } else if (message.type === 'edit') {
          await applyDesign(message);
        } else if (message.type === 'save') {
          const document = await documentNow();
          if (!document.isUntitled) await document.save();
          else await vscode.commands.executeCommand('workbench.action.files.save');
        } else if (message.type === 'print') {
          const document = await documentNow();
          await require('./print').printDocument(document, workspace);
        } else if (message.type === 'fullscreen') {
          await vscode.commands.executeCommand('workbench.action.toggleMaximizeEditorGroup');
        } else if (message.type === 'copyPath' && !initialDocument.isUntitled) {
          await vscode.commands.executeCommand('copyFilePath', uri);
        } else if (message.type === 'copyCode' && typeof message.text === 'string') {
          await vscode.env.clipboard.writeText(message.text);
          await post({ type: 'codeCopied' });
        } else if (message.type === 'outlineDepth' && outlineDepths.includes(message.depth)) {
          await context.globalState.update(outlineDepthKey, message.depth);
        } else if (message.type === 'scrollPosition' && scrollPositionKey &&
                   Number.isFinite(message.x) && Number.isFinite(message.y)) {
          pendingScrollPosition = { x: message.x, y: message.y };
          if (scrollSaveTimer === undefined) scrollSaveTimer = setTimeout(saveScrollPosition, 250);
        }
      } catch (error) {
        if (!active) return;
        if (message.type === 'edit') void post({ type: 'retry' });
        void notify.error('HTML Editor: ' + error.message);
      }
    })
  ];
  panel.onDidDispose(() => {
    active = false;
    clearTimeout(refreshTimer);
    saveScrollPosition();
    subscriptions.forEach(item => item.dispose());
  });
  const initialScrollPosition = scrollPositionKey
    ? pendingScrollPosition ?? context.globalState.get(scrollPositionKey)
    : undefined;
  const frame = takeTextPreview(initialDocument);
  const initialSnapshot = buildDocumentMessage(initialDocument, 'snapshot', initialScrollPosition, frame?.snapshot);
  ready = true;
  webview.html = withFirstFrame(shell(
    webview,
    media,
    markdown,
    context.globalState.get(outlineDepthKey, defaultOutlineDepth),
    lineMarks,
    uri.toString(),
    initialSnapshot
  ), frame);
  return panel;

  function acknowledge(document, raw) {
    return raw ? sendDocument(document, 'ack') : post({ type: 'ack', version: document.version });
  }

  async function applyDesign(message) {
    if (expectedWrite || typeof message.body !== 'string') return;
    const document = await documentNow();
    if (message.version !== document.version) {
      await sendDocument(document, 'conflict');
      return;
    }
    const source = document.getText();
    const { start, end, bodySource } = parseSource(source);
    // VS Code stores text in the document's configured line ending.
    const eol = document.eol === vscode.EndOfLine.CRLF ? '\r\n' : '\n';
    const body = message.body.replace(/\r\n|\r|\n/g, eol);
    if (body === bodySource) {
      await acknowledge(document, message.raw);
      return;
    }
    const edit = new vscode.WorkspaceEdit();
    const changes = require('diff').diffChars(bodySource, body, { timeout: 80 });
    let position = start;
    const cutsLineEnding = changes && changes.some(change => {
      if (!change.added) position += change.value.length;
      return source[position - 1] === '\r' && source[position] === '\n';
    });
    if (!changes || cutsLineEnding) {
      edit.replace(uri, new vscode.Range(document.positionAt(start), document.positionAt(end)), body);
    } else {
      let offset = start;
      let index = 0;
      // Group additions and deletions between unchanged spans into one edit.
      while (index < changes.length) {
        const change = changes[index];
        if (!change.added && !change.removed) {
          offset += change.value.length;
          index++;
          continue;
        }
        const from = offset;
        let replacement = '';
        while (index < changes.length && (changes[index].added || changes[index].removed)) {
          const part = changes[index++];
          if (part.removed) offset += part.value.length;
          else replacement += part.value;
        }
        edit.replace(uri, new vscode.Range(document.positionAt(from), document.positionAt(offset)), replacement);
      }
    }
    const expectedText = source.slice(0, start) + body + source.slice(end);
    expectedWrite = true;
    let applied;
    try {
      applied = await vscode.workspace.applyEdit(edit);
    } finally {
      expectedWrite = false;
    }
    if (!active) return;
    if (applied && document.getText() === expectedText) {
      await acknowledge(document, message.raw);
      return;
    }
    await sendDocument(document, 'conflict');
  }
}

function shell(webview, media, markdown, outlineDepth, lineMarks, documentKey, initialSnapshot) {
  const nonce = randomBytes(18).toString('base64');
  const asset = filename => escapeAttribute(webview.asWebviewUri(vscode.Uri.joinPath(media, filename)).toString());
  const markAsset = name => escapeAttribute(webview.asWebviewUri(vscode.Uri.joinPath(lineMarks, name)).toString());
  const source = webview.cspSource;
  return [
    '<!doctype html><html lang="en"><head><meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'nonce-' + nonce +
      '\'; style-src ' + source + ' \'unsafe-inline\' https: http: blob:; img-src ' + source +
      ' data: https: http: blob:; connect-src ' + source + '; font-src ' + source + ' data: blob: https: http:; media-src ' + source +
      ' https: http: data: blob:; frame-src about:; worker-src blob:; base-uri ' + source + ' https: http:;">',
    '<link rel="stylesheet" href="' + asset('design.css') + '"><link rel="stylesheet" href="' + markAsset('line-marks.css') + '"><title>HTML Design View</title></head>',
    '<body data-resource-origin="' + escapeAttribute(source) + '" data-line-marks-file="' + escapeAttribute(documentKey) + '" data-line-marks-language="' + escapeAttribute(vscode.env.language) + '">',
    '<nav id="tools" aria-label="Formatting"><div class="tool-group">',
    '<button id="outline-toggle" type="button" aria-controls="outline" aria-expanded="true" aria-label="Hide document outline" title="Hide document outline">',
    '<span class="outline-icon" aria-hidden="true"></span></button>',
    '<label class="outline-depth-control" title="Filter outline by heading level">',
    '<span class="outline-depth-icon" aria-hidden="true"></span><span class="outline-depth-caption" aria-hidden="true"></span>',
    '<select id="outline-depth" aria-label="Highest heading level shown in the outline" aria-controls="outline">',
    ...outlineDepths.map((level, index) => '<option value="' + level + '"' + (level === outlineDepth ? ' selected' : '') + '>' +
      (index === 0 ? 'All headings' : 'H' + level) + '</option>'),
    '</select></label><button type="button" data-line-mark-button></button></div></nav>',
    '<aside id="conflict" hidden><span>The HTML source changed while you were editing. Copy your draft before reloading if you want to keep it.</span>',
    '<button id="copy" type="button">Copy draft</button><button id="reload" type="button">Reload source</button></aside>',
    '<div class="design-workspace">',
    '<nav id="outline" aria-label="Document outline">',
    '<div class="outline-scroll"><p id="outline-empty">No headings to show</p><ul id="outline-entries" class="outline-list"></ul></div></nav>',
    '<div id="outline-divider" role="separator" tabindex="0" aria-label="Outline width" aria-orientation="vertical" aria-controls="outline" title="Drag to resize the outline"></div>',
    '<main id="canvas" aria-label="Design canvas">',
    '<div id="find-bar" role="search" lang="zh-CN" aria-label="查找 HTML 正文" hidden>',
    '<div class="find-row">',
    '<input id="find-query" type="search" placeholder="在文档中搜索…" aria-label="在文档中搜索" autocomplete="off" spellcheck="false">',
    '<span id="find-count" role="status"></span>',
    '<div class="find-controls">',
    '<button id="find-case" type="button" aria-label="区分大小写" title="区分大小写" aria-pressed="false">Aa</button>',
    '<button id="find-word" type="button" aria-label="全词匹配" title="全词匹配" aria-pressed="false">W</button>',
    '<button id="find-regex" type="button" aria-label="使用正则表达式" title="使用正则表达式" aria-pressed="false">.*</button>',
    '<button id="find-replace-toggle" type="button" aria-label="显示替换" title="显示替换" aria-expanded="false" aria-controls="find-replace-row">R</button>',
    '<button id="find-previous" type="button" aria-label="上一个匹配" title="上一个（Shift+Enter）" disabled>↑</button>',
    '<button id="find-next" type="button" aria-label="下一个匹配" title="下一个（Enter）" disabled>↓</button>',
    '<button id="find-close" type="button" aria-label="关闭查找" title="关闭（Esc）">×</button></div></div>',
    '<div id="find-replace-row" class="find-row" hidden>',
    '<input id="find-replacement" type="text" placeholder="替换为…" aria-label="替换为" autocomplete="off" spellcheck="false">',
    '<button id="find-replace-one" type="button" disabled>替换</button>',
    '<button id="find-replace-all" type="button" disabled>全部替换</button>',
    '</div></div></main>',
    '<div id="paragraph-actions" role="group" aria-label="Block actions" hidden>',
    '<button id="paragraph-add" class="compact-tool" type="button" aria-label="Add a paragraph below" title="Add a paragraph below">+</button>',
    '<button id="table-delete" class="compact-tool trash-icon" type="button" lang="zh-CN" aria-label="删除整个表格" title="删除整个表格" hidden></button></div>',
    '<div id="code-actions" role="group" lang="zh-CN" aria-label="代码块操作" hidden>',
    '<button id="code-delete" class="compact-tool trash-icon" type="button" aria-label="删除代码块" title="删除代码块"></button>',
    '<button id="code-copy" class="compact-tool" type="button" aria-label="复制代码" title="复制代码"></button></div>',
    '<button id="table-actions" class="compact-tool" type="button" lang="zh-CN" aria-label="编辑表格行列" title="编辑表格行列" aria-controls="table-menu" aria-expanded="false" hidden>⋯</button>',
    '<div id="table-menu" role="group" lang="zh-CN" aria-label="表格编辑" hidden></div></div>',
    '<footer><span id="filename"></span>',
    '<div class="document-status"><span id="breadcrumb" aria-label="Element path">body</span><span id="status" role="status">Loading…</span></div>',
    '<div class="zoom-controls" role="group" aria-label="Page zoom">',
    '<button id="zoom-out" type="button" aria-label="Zoom out">−</button>',
    '<input id="zoom-slider" type="range" min="50" max="300" value="' + defaultHtmlZoom + '" aria-label="Page zoom" aria-valuetext="' + defaultHtmlZoom + '%">',
    '<button id="zoom-in" type="button" aria-label="Zoom in">+</button>',
    '<input id="zoom-actual" type="text" inputmode="numeric" aria-label="Page zoom percentage" title="Enter a zoom percentage" value="' + defaultHtmlZoom + '%">',
    '<button id="zoom-reset" class="compact-tool" type="button" aria-label="Reset zoom to ' + defaultHtmlZoom + '%" title="Reset zoom to ' + defaultHtmlZoom + '%">↺</button></div>',
    '<div class="actions"><button id="source" type="button">HTML</button>',
    '<button id="fullscreen" type="button" title="Toggle between full screen and split view">Full screen</button><button id="print" type="button">Print / PDF</button></div></footer>',
    '<dialog id="dialog"><form method="dialog"><h2 id="dialog-title"></h2><div id="fields"></div>',
    '<div class="dialog-actions"><button value="cancel" formnovalidate>Cancel</button><button class="primary" value="apply">Apply</button></div>',
    '</form></dialog>',
    ...(initialSnapshot
      ? ['<script id="html-initial-snapshot" type="application/json" nonce="' + nonce + '">' + escapeJsonForScript(JSON.stringify(initialSnapshot)) + '</script>']
      : []),
    '<script nonce="' + nonce + '" defer src="' + asset('source-tree.js') + '"></script>',
    '<script nonce="' + nonce + '" defer src="' + asset('resources.js') + '"></script>',
    '<script nonce="' + nonce + '" defer src="' + asset('html-outline.js') + '"></script>',
    '<script nonce="' + nonce + '" defer src="' + asset('block-controls.js') + '"></script>',
    '<script nonce="' + nonce + '" defer src="' + asset('html-paste.js') + '"></script>',
    '<script nonce="' + nonce + '" defer src="' +
      escapeAttribute(webview.asWebviewUri(vscode.Uri.joinPath(markdown, 'markdown-it.umd.min.js')).toString()) + '"></script>',
    '<script nonce="' + nonce + '" defer src="' + asset('markdown-paste.js') + '"></script>',
    '<script nonce="' + nonce + '" defer src="' + asset('html-find.js') + '"></script>',
    '<script nonce="' + nonce + '" defer src="' + asset('html-table.js') + '"></script>',
    '<script nonce="' + nonce + '" defer src="' + asset('table-controls.js') + '"></script>',
    '<script type="module" nonce="' + nonce + '" src="' + asset('design.js') + '"></script>',
    '<script type="module" nonce="' + nonce + '" src="' + markAsset('line-marks.mjs') + '"></script></body></html>'
  ].join('\n');
}

exports.activate = activate;
