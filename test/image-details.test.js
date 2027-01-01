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
    clientLeft: 0,
    clientTop: 0,
    clientWidth: 400,
    clientHeight: 300,
    scrollWidth: 400,
    scrollHeight: 300,
    scrollLeft: 0,
    scrollTop: 0,
    getBoundingClientRect() {
      return { left: 0, top: 0, width: this.offsetWidth, height: this.offsetHeight };
    },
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
    hasAttribute(name) { return this.attributes.has(name); },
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

test('image opens without a metadata read, loads details on demand and respects opt-in copy feedback', async () => {
  const copied = [];
  const postedToWebview = [];
  let onMessage;
  let webviewMessageHandler;
  let notifications = false;
  let reads = 0;
  let refresh, restored;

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
      getConfiguration: () => ({ get: (key, def) => key === 'notifications' ? notifications : def }),
      fs: {
        stat: async () => ({ size: pngBytes.length, ctime: 1, mtime: 2 }),
        readFile: async () => { reads++; return pngBytes; },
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
    if (id === '../../../src/file-refresh.js') return {
      watchFile: (panel, uri, fn) => { refresh = fn; return () => fn(() => true, true); },
      readPreviewFile: vscode.workspace.fs.readFile,
      takeRestored: async () => restored,
    };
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
    ['metadataSections', makeElement('metadataSections')],
    ['metadataActions', makeElement('metadataActions')],
    ['toggleImageShadow', makeElement('toggleImageShadow')],
    ['toggleDetails', makeElement('toggleDetails', { dataset: { action: 'toggleDetails', showLabel: '显示详情', hideLabel: '隐藏详情' } })],
    ['copyImagePath', makeElement('copyImagePath', { dataset: { action: 'copyFilePath' } })],
    ['copyFeedback', makeElement('copyFeedback')],
    ['resizeHandle', makeElement('resizeHandle')],
  ]);
  const thumbnail = makeElement('thumbnail');
  const imageWrapper = makeElement('imageWrapper', { dataset: { file: document.uri.toString() } });
  const positionKey = 'fileEditor.image.position:' + document.uri.toString();
  const storage = new Map([[positionKey, JSON.stringify({ zoom: 2, x: 0.4, y: 0.6 })]]);
  imageWrapper.scrollWidth = 1200;
  imageWrapper.scrollHeight = 900;
  const docListeners = new Map();
  let state = {};
  const pendingMessages = [];

  const windowListeners = new Map();
  const scheduled = [];

  const sandbox = {
    localStorage: { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value) },
    acquireVsCodeApi: () => ({
      getState: () => state,
      setState: next => { state = next; },
      postMessage: msg => {
        if (msg.command) pendingMessages.push(onMessage(msg));
      },
    }),
    document: {
      body: { style: {} },
      documentElement: { hasAttribute: key => key === 'data-file-editor-notifications' && notifications },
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
        if (!windowListeners.has(type)) windowListeners.set(type, []);
        windowListeners.get(type).push(fn);
      },
      dispatchEvent(type, event = {}) {
        for (const fn of windowListeners.get(type) || []) fn(event);
      },
    },
    getComputedStyle: () => ({ paddingLeft: '20', paddingRight: '20', paddingTop: '20', paddingBottom: '20' }),
    ResizeObserver: class { observe() {} },
    setTimeout: (fn, ms) => {
      if (ms === 0) scheduled.push(fn);
      return fn;
    },
    clearTimeout: () => {},
  };
  runInNewContext(scripts[0][1], sandbox);
  assert.equal(state.zoom, 2);
  assert.equal(imageWrapper.scrollLeft, 280);
  assert.equal(imageWrapper.scrollTop, 390);
  imageWrapper.scrollLeft = 400;
  imageWrapper.scrollTop = 300;
  imageWrapper.dispatchEvent('scroll');
  assert.deepEqual(JSON.parse(storage.get(positionKey)), { zoom: 2, x: 0.5, y: 0.5 });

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

  // 3. The explicit toolbar button also copies silently unless notifications are enabled.
  const click = async id => {
    for (const fn of docListeners.get('click') || []) fn({ target: elements.get(id) });
    await Promise.all(pendingMessages.splice(0));
  };
  await click('copyImagePath');
  assert.equal(copied.pop(), targetPath);
  assert.deepEqual(postedToWebview, []);
  assert.equal(elements.get('copyFeedback').classList.contains('show'), false);
  notifications = true;
  for (const fn of docListeners.get('click') || []) {
    fn({ target: elements.get('copyImagePath') });
  }
  await Promise.all(pendingMessages.splice(0));
  assert.deepEqual(copied, [targetPath, targetPath, targetPath]);
  assert.deepEqual(postedToWebview, [{ command: 'filePathCopied', filePath: targetPath }]);
  assert.equal(elements.get('copyFeedback').classList.contains('show'), true);
  assert.match(elements.get('copyFeedback').textContent, /已复制/);

  assert.equal(reads, 0);
  const initialHtml = panel.webview.html;
  await click('toggleDetails');
  assert.equal(reads, 1);
  assert.equal(postedToWebview.at(-1).command, 'details');
  assert.match(elements.get('metadataSections').innerHTML, /fig1\.png/);
  assert.match(elements.get('metadataSections').innerHTML, /1 x 1/);
  assert.equal(panel.webview.html, initialHtml);
  await click('toggleDetails');
  await click('toggleDetails');
  assert.equal(reads, 1);

  // 4. Zoomed-in pannable state and drag-to-pan left/right/up/down without triggering clipboard copy
  imageWrapper.scrollWidth = 1200;
  imageWrapper.scrollHeight = 900;
  imageWrapper.scrollLeft = 300;
  imageWrapper.scrollTop = 200;
  elements.get('imagePreview').dispatchEvent('load');
  assert.equal(imageWrapper.classList.contains('is-pannable'), true);

  let defaultPrevented = false;
  imageWrapper.dispatchEvent('mousedown', {
    button: 0,
    clientX: 250,
    clientY: 180,
    preventDefault() { defaultPrevented = true; },
  });
  assert.equal(defaultPrevented, true);

  // Drag left by 120px and up by 60px -> scrollLeft increases by 120, scrollTop increases by 60
  sandbox.window.dispatchEvent('mousemove', { clientX: 130, clientY: 120, buttons: 1 });
  assert.equal(imageWrapper.classList.contains('is-dragging'), true);
  assert.equal(imageWrapper.scrollLeft, 420);
  assert.equal(imageWrapper.scrollTop, 260);

  // Drag right by 50px -> scrollLeft moves back to 300 + 70 = 370
  sandbox.window.dispatchEvent('mousemove', { clientX: 180, clientY: 120, buttons: 1 });
  assert.equal(imageWrapper.scrollLeft, 370);

  sandbox.window.dispatchEvent('mouseup', {});
  assert.equal(imageWrapper.classList.contains('is-dragging'), false);

  // Synthetic click right after drag must NOT copy path
  const copyCountBeforePostDragClick = copied.length;
  elements.get('imagePreview').dispatchEvent('click');
  await Promise.all(pendingMessages.splice(0));
  assert.equal(copied.length, copyCountBeforePostDragClick);
  while (scheduled.length) scheduled.shift()();

  // Subsequent genuine click (with tiny 2px hand jitter) still copies path silently
  imageWrapper.dispatchEvent('mousedown', { button: 0, clientX: 100, clientY: 100, preventDefault() {} });
  sandbox.window.dispatchEvent('mousemove', { clientX: 102, clientY: 101, buttons: 1 });
  sandbox.window.dispatchEvent('mouseup', {});
  elements.get('imagePreview').dispatchEvent('click');
  await Promise.all(pendingMessages.splice(0));
  assert.equal(copied.length, copyCountBeforePostDragClick + 1);

  // Mousedown on native scrollbar region does not start custom drag
  const prevLeft = imageWrapper.scrollLeft;
  imageWrapper.dispatchEvent('mousedown', { button: 0, clientX: 405, clientY: 100, preventDefault() {} });
  sandbox.window.dispatchEvent('mousemove', { clientX: 200, clientY: 100, buttons: 1 });
  assert.equal(imageWrapper.scrollLeft, prevLeft);
  assert.equal(await refresh(() => true, false, { size: 0 }), false);
  assert.equal(panel.webview.html, initialHtml);
  await refresh(() => true, false, { size: pngBytes.length });
  assert.notEqual(panel.webview.html, initialHtml);
  assert.equal(reads, 1);

  restored = { frame: { src: 'data:image/png;base64,' + pngBytes.toString('base64'), original: true } };
  await provider.resolveCustomEditor(document, panel, {});
  assert.match(panel.webview.html, /<img data-fve-ready src="data:image\/png;base64,/);
  assert.equal(panel.webview.html.split(restored.frame.src).length, 2, 'only one copy of the embedded image');
  await refresh(() => true, true, { size: pngBytes.length });
  assert.ok(!panel.webview.html.includes(restored.frame.src), 'a manual refresh must use the current file');
});
