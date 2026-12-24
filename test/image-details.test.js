const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createRequire } = require('node:module');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');

const imageDetailsDir = join(__dirname, '../integrations/image-details');
const imageDetailsRequire = createRequire(join(imageDetailsDir, 'package.json'));
const built = imageDetailsRequire('esbuild').buildSync({
  entryPoints: [join(imageDetailsDir, 'src/imageDetailsEditor.ts')],
  platform: 'node',
  format: 'cjs',
  bundle: true,
  write: false,
  external: ['vscode', 'jimp', '../../../src/file-refresh.js', '../../../src/shortcut-settings.js'],
});

// Minimal 1x1 PNG
const pngBytes = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
);

function createUri(fsPath) {
  const pathStr = fsPath.replace(/\\/g, '/');
  return {
    scheme: 'file',
    fsPath,
    path: pathStr,
    query: '',
    with(change) {
      return { ...this, ...change };
    },
    toString() {
      return `file://${this.path}${this.query ? '?' + this.query : ''}`;
    },
  };
}

function makeElement(id, attrs = {}) {
  const listeners = new Map();
  const classes = new Set();
  const el = {
    id,
    dataset: { ...(attrs.dataset || {}) },
    attributes: new Map(),
    style: {},
    hidden: false,
    textContent: '',
    focused: false,
    naturalWidth: 1,
    naturalHeight: 1,
    offsetWidth: 400,
    offsetHeight: 300,
    clientWidth: 400,
    clientHeight: 300,
    scrollWidth: 400,
    scrollHeight: 300,
    scrollLeft: 0,
    scrollTop: 0,
    classList: {
      add: name => classes.add(name),
      remove: name => classes.delete(name),
      contains: name => classes.has(name),
      toggle: (name, force) => {
        if (force === undefined) {
          if (classes.has(name)) { classes.delete(name); return false; }
          classes.add(name); return true;
        }
        if (force) classes.add(name); else classes.delete(name);
        return force;
      },
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    dispatchEvent(type, event = {}) {
      for (const fn of listeners.get(type) || []) fn(event);
    },
    setAttribute(name, value) { this.attributes.set(name, value); },
    focus() { this.focused = true; },
    closest(selector) {
      if (selector === '[data-action]' && this.dataset.action) return this;
      if (selector === '[data-copy]' && this.dataset.copy) return this;
      return null;
    },
  };
  return el;
}

test('clicking the image or thumbnail copies the path silently while the copy button still shows feedback', async () => {
  const copied = [];
  const postedToWebview = [];
  let onMessage;
  let webviewMessageHandler;

  const vscode = {
    env: {
      language: 'zh-cn',
      clipboard: {
        writeText: async text => { copied.push(text); },
      },
    },
    Uri: {
      joinPath: (base, ...parts) => createUri(join(base.fsPath, ...parts)),
    },
    workspace: {
      getConfiguration: () => ({ get: (_k, def) => def }),
      fs: {
        stat: async () => ({ size: pngBytes.length, ctime: 1, mtime: 2 }),
        readFile: async () => pngBytes,
      },
    },
    window: {
      showErrorMessage: () => {},
      showWarningMessage: () => {},
      showInformationMessage: () => {},
    },
  };

  const mod = { exports: {} };
  const customRequire = id => {
    if (id === 'vscode') return vscode;
    if (id === '../../../src/file-refresh.js') return { watchFile: () => async () => {} };
    if (id === '../../../src/shortcut-settings.js') return { bindShortcutSettings: () => {} };
    return imageDetailsRequire(id);
  };
  new Function('module', 'exports', 'require', '__dirname', '__filename', built.outputFiles[0].text)(
    mod,
    mod.exports,
    customRequire,
    join(imageDetailsDir, 'src'),
    join(imageDetailsDir, 'src/imageDetailsEditor.ts'),
  );

  const provider = new mod.exports.ImageDetailsEditorProvider({
    extensionUri: createUri('/ext/integrations/image-details'),
    globalState: { get: () => undefined, update: () => {} },
  });

  const targetPath = '/zengxiangxiang/mps/ControlMol/fig1.png';
  const document = { uri: createUri(targetPath), dispose() {} };
  const panel = {
    webview: {
      cspSource: 'vscode-webview://test',
      html: '',
      options: {},
      asWebviewUri: uri => uri,
      onDidReceiveMessage(fn) {
        onMessage = fn;
        return { dispose() {} };
      },
      postMessage: async msg => {
        postedToWebview.push(msg);
        if (webviewMessageHandler) webviewMessageHandler({ data: msg });
        return true;
      },
    },
    onDidDispose() {},
  };

  await provider.resolveCustomEditor(document, panel, {});

  const scripts = [...panel.webview.html.matchAll(/<script nonce="[^"]+">([\s\S]*?)<\/script>/g)];
  assert.equal(scripts.length, 1);

  const elements = new Map([
    ['imagePreview', makeElement('imagePreview')],
    ['imageContainer', makeElement('imageContainer')],
    ['zoomLevel', makeElement('zoomLevel')],
    ['metadataPanel', makeElement('metadataPanel')],
    ['toggleImageShadow', makeElement('toggleImageShadow')],
    ['toggleDetails', makeElement('toggleDetails', { dataset: { showLabel: '显示详情', hideLabel: '隐藏详情' } })],
    ['copyImagePath', makeElement('copyImagePath', { dataset: { action: 'copyFilePath' } })],
    ['copyFeedback', makeElement('copyFeedback')],
    ['resizeHandle', makeElement('resizeHandle')],
  ]);
  const thumbnail = makeElement('thumbnail');
  const imageWrapper = makeElement('imageWrapper');
  const docListeners = new Map();
  let state = {};
  const pendingMessages = [];

  const sandbox = {
    acquireVsCodeApi: () => ({
      getState: () => state,
      setState: next => { state = next; },
      postMessage: msg => {
        if (msg.command) pendingMessages.push(onMessage(msg));
      },
    }),
    document: {
      body: { style: {} },
      activeElement: null,
      getElementById: id => elements.get(id) || null,
      querySelector: sel => {
        if (sel === '.image-wrapper') return imageWrapper;
        if (sel === '.thumbnail-image') return thumbnail;
        if (sel === '.container') return { offsetWidth: 800 };
        return null;
      },
      addEventListener(type, fn) {
        if (!docListeners.has(type)) docListeners.set(type, []);
        docListeners.get(type).push(fn);
      },
    },
    window: {
      addEventListener(type, fn) {
        if (type === 'message') webviewMessageHandler = fn;
      },
    },
    getComputedStyle: () => ({ paddingLeft: '20', paddingRight: '20', paddingTop: '20', paddingBottom: '20' }),
    ResizeObserver: class { observe() {} },
    setTimeout: fn => fn,
    clearTimeout: () => {},
  };
  runInNewContext(scripts[0][1], sandbox);

  // 1. Clicking main image copies path silently (no toast, no button flash)
  elements.get('imagePreview').dispatchEvent('click');
  await Promise.all(pendingMessages.splice(0));
  assert.equal(elements.get('imagePreview').focused, true);
  assert.deepEqual(copied, [targetPath]);
  assert.deepEqual(postedToWebview, []);
  assert.equal(elements.get('copyFeedback').classList.contains('show'), false);
  assert.equal(elements.get('copyImagePath').classList.contains('copied'), false);

  // 2. Clicking thumbnail also copies path silently
  thumbnail.dispatchEvent('click');
  await Promise.all(pendingMessages.splice(0));
  assert.deepEqual(copied, [targetPath, targetPath]);
  assert.deepEqual(postedToWebview, []);
  assert.equal(elements.get('copyFeedback').classList.contains('show'), false);

  // 3. Clicking the explicit Copy Full Path toolbar button still shows feedback
  for (const fn of docListeners.get('click') || []) {
    fn({ target: elements.get('copyImagePath') });
  }
  await Promise.all(pendingMessages.splice(0));
  assert.deepEqual(copied, [targetPath, targetPath, targetPath]);
  assert.deepEqual(postedToWebview, [{ command: 'filePathCopied', filePath: targetPath }]);
  assert.equal(elements.get('copyFeedback').classList.contains('show'), true);
  assert.match(elements.get('copyFeedback').textContent, /已复制/);
});
