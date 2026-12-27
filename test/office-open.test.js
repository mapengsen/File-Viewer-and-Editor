const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createRequire } = require('node:module');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');

const office = join(__dirname, '../integrations/office-viewer');
const { buildSync } = createRequire(join(office, 'package.json'))('esbuild');
function load(entry, vscode, refresh) {
  const result = buildSync({
    entryPoints: [join(office, 'src/provider', entry)],
    tsconfig: join(office, 'tsconfig.json'),
    platform: 'node', format: 'cjs', bundle: true, write: false,
    external: ['vscode', 'jszip', '../../../../../src/file-refresh.js', '../../../../src/file-refresh.js'],
  });
  const module = {};
  runInNewContext(result.outputFiles[0].text, {
    module, Uint8Array, ArrayBuffer, TextEncoder, process, console,
    require: id => id === 'vscode' ? vscode : id.endsWith('/file-refresh.js') ? refresh : require(id),
  });
  return module.exports;
}

test('office previews keep binary content and never expose adjacent pooled bytes', async () => {
  const pool = Buffer.from([99, 1, 2, 3, 98]);
  const preview = pool.subarray(1, 4);
  const { loadOfficePayload, bytesToPayloadBuffer } = load('handlers/officeContent.ts', {}, {
    takePreloaded: async () => undefined,
    readPreviewFile: async () => preview,
  });
  const uri = { scheme: 'vscode-remote', fsPath: '/data.xlsx', toString: () => 'vscode-remote://session/data.xlsx' };
  const payload = await loadOfficePayload(uri, {}, false);
  assert.ok(payload.buffer instanceof Uint8Array);
  assert.deepEqual([...new Uint8Array(payload.buffer.buffer)], [1, 2, 3]);
  const whole = new Uint8Array([4, 5, 6]);
  assert.equal(bytesToPayloadBuffer(whole).buffer, whole.buffer);
});

test('muted office viewers still protect unsaved changes and offer a separate file on save', async () => {
  let change, suggested, target;
  const writes = [], events = {};
  const Uri = { file: path => ({ path, fsPath: path, scheme: 'file', toString: () => path }) };
  const vscode = {
    Uri, commands: { executeCommand() {} },
    workspace: {
      getConfiguration: () => ({ get: () => false }),
      fs: { writeFile: (uri, bytes) => writes.push([uri.fsPath, ...bytes]) },
    },
    window: { showSaveDialog: ({ defaultUri }) => { suggested = defaultUri; return target; } },
  };
  const { handleCommonEvent } = load('compress/commonHandler.ts', vscode, {
    watchFile: (_, __, callback) => { change = callback; },
  });
  const handler = { panel: {}, on(id, fn) { events[id] = fn; return this; }, emit() {} };
  const uri = Uri.file('data.xlsx');
  handleCommonEvent(uri, handler);
  events.change(true);
  assert.equal(await change(() => true, false), false);
  await events.save([1, 2]);
  assert.equal(suggested.fsPath, 'data-copy.xlsx');
  assert.deepEqual(writes, []);
  target = uri;
  await assert.rejects(events.save([1, 2]), /changed on disk/);
  target = suggested;
  await events.save([1, 2]);
  assert.deepEqual(writes, [['data-copy.xlsx', 1, 2]]);
});

test('an inline gallery skips the duplicate listing and keeps automatic refresh active', async () => {
  let refresh, reads = 0;
  const listeners = {};
  const { Handler } = load('../common/handler.ts', {}, {
    watchFile: (_, __, callback) => { refresh = callback; },
  });
  const handler = new Handler({}, {
    listeners: () => [],
    on(name, fn) { listeners[name] = fn; },
  });
  handler.onFileOpen({}, async () => { reads++; }, 'images');
  await listeners.images({ initialPayloadConsumed: true });
  assert.equal(reads, 0);
  await refresh(() => true, false);
  assert.equal(reads, 1);
  await listeners.images();
  assert.equal(reads, 2);
});

test('embedded TOML snapshots reach the window listener exactly once, then reload asks the host', async () => {
  const initialMessages = [
    { type: 'tomlSnapshot', content: { text: '[model]', reset: true, version: 1 } },
    { type: 'tomlProblem', content: { version: 1 } },
  ];
  const result = buildSync({
    entryPoints: [join(office, 'src/react/util/vscode.ts')],
    platform: 'browser', format: 'cjs', bundle: true, write: false,
  });
  const module = {}, sent = [], received = [];
  const window = new EventTarget();
  window.acquireVsCodeApi = () => ({ postMessage: message => sent.push(message.type) });
  window.addEventListener('message', e => received.push(e.data));
  runInNewContext(result.outputFiles[0].text, {
    module, window, MessageEvent, queueMicrotask, navigator: { userAgent: '' },
    document: { getElementById: id => id === 'office-configs'
      ? { getAttribute: () => JSON.stringify({ initialMessages }) } : null },
  });
  module.exports.handler.emit('init');
  await Promise.resolve();
  assert.deepEqual(JSON.parse(JSON.stringify(received)), initialMessages);
  module.exports.handler.emit('init');
  await Promise.resolve();
  assert.equal(received.length, 2);
  assert.deepEqual(sent, ['fileEditorShortcutsReady', 'init']);
});
