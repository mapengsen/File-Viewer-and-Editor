const { test } = require('node:test');
const assert = require('node:assert/strict');
const { setTimeout: wait } = require('node:timers/promises');
const { prepareRestoredTabs, takePreloaded, takeRestored, takeTextPreview } = require('../src/startup');
const manifest = require('../package.json');

class Uri {
  constructor(path, scheme = 'file') {
    Object.assign(this, { path, fsPath: path, scheme });
  }
  toString() { return this.scheme + ':' + this.path; }
  static joinPath(uri) { return new Uri('/folder', uri.scheme); }
}
class TabInputText {
  constructor(uri) { this.uri = uri; }
}
class TabInputCustom {
  constructor(uri, viewType) { Object.assign(this, { uri, viewType }); }
}

function session(t, { enabled = true, associations = {}, renderer } = {}) {
  const calls = [], reads = [], models = [], watchers = new Set(), stats = new Map();
  const left = { tabs: [] }, right = { tabs: [] };
  function add(name, type, group = left, scheme) {
    const uri = new Uri('/folder/' + name, scheme);
    const tab = {
      input: type ? new TabInputCustom(uri, type) : new TabInputText(uri),
      get isActive() { return group.activeTab === tab; }
    };
    group.tabs.push(tab);
    return tab;
  }
  let notify;
  const tabGroups = {
    activeTabGroup: left, all: [left, right],
    onDidChangeTabs(fn) { notify = fn; return { dispose() { notify = undefined; } }; }
  };
  const workspace = {
    getConfiguration: () => ({ get: k => k === 'editorAssociations' ? associations : enabled }),
    async openTextDocument(uri) { models.push(uri.path); },
    fs: {
      async stat(uri) {
        return stats.get(uri.path) ?? { size: 3, ctime: 1, mtime: 2 };
      },
      async readFile(uri) {
        reads.push(uri.path);
        return new Uint8Array([1, 2, 3]);
      }
    },
    createFileSystemWatcher() {
      const watcher = {
        onDidChange(cb) { this.change = cb; },
        onDidCreate(cb) { this.create = cb; },
        onDidDelete(cb) { this.delete = cb; },
        dispose() { watchers.delete(this); }
      };
      watchers.add(watcher);
      return watcher;
    }
  };
  const vscode = {
    window: { tabGroups, showTextDocument: () => calls.push('show') },
    workspace, TabInputCustom, TabInputText, Uri, RelativePattern: class {},
    commands: { executeCommand: cmd => calls.push(cmd) }
  };
  const context = { extension: { packageJSON: manifest }, subscriptions: [] };
  const start = prepareRestoredTabs(vscode, context, renderer);
  const dispose = () => context.subscriptions.forEach(d => d.dispose());
  t.after(() => {
    dispose();
    assert.deepEqual(calls, [], 'preloading must never issue UI commands');
    assert.equal(watchers.size, 0);
  });
  return {
    start, add, dispose, left, right, tabGroups, reads, models, watchers, stats, workspace,
    change: e => notify?.({ closed: [], changed: [], ...e })
  };
}

test('warms every contributed selector across splits without selecting or replacing any tab', async t => {
  const s = session(t);
  const focus = s.left.activeTab = s.add('focus.png', 'fileEditor.imageDetails.viewer');
  const split = s.right.activeTab = s.add('notes.md', 'fileEditor.markdownViewer', s.right);
  const expectedText = [], expectedBinary = [];
  let n = 0;
  for (const editor of manifest.contributes.customEditors) {
    for (const { filenamePattern } of editor.selector) {
      const name = 'sample' + (++n) + filenamePattern.slice(1).toUpperCase();
      const tab = s.add(name, editor.viewType, n % 2 ? s.left : s.right, n % 2 ? 'file' : 'vscode-remote');
      (/\.(md|markdown|toml|html?)$/i.test(name) ? expectedText : expectedBinary).push(tab.input.uri.path);
    }
  }
  const original = [...s.left.tabs, ...s.right.tabs];
  s.start();
  await wait(430);
  assert.deepEqual(s.models.sort(), expectedText.sort());
  assert.deepEqual(s.reads.sort(), expectedBinary.sort());
  assert.deepEqual([...s.left.tabs, ...s.right.tabs], original);
  assert.equal(s.tabGroups.activeTabGroup, s.left);
  assert.equal(s.left.activeTab, focus);
  assert.equal(s.right.activeTab, split);
  for (const tab of original) {
    const uri = tab.input.uri;
    const bytes = await takePreloaded(uri);
    if (expectedBinary.includes(uri.path)) assert.deepEqual([...bytes], [1, 2, 3]);
    else assert.equal(bytes, undefined);
    assert.equal(await takePreloaded(uri), undefined, 'consume once only');
  }
  assert.equal(s.watchers.size, 0);
});

test('restored built-in and text tabs use the manifest and respect editor overrides', async t => {
  const s = session(t, { associations: { '*.pdf': 'another.pdf', '*.html': 'default' } });
  s.start();
  await wait(330);
  s.left.activeTab = s.add('draft.md');
  s.left.activeTab.isDirty = true;
  s.add('photo.PNG', 'imagePreview.previewEditor');
  s.add('photo.PNG', 'fileEditor.imageDetails.viewer', s.right);
  s.add('notes.md', 'vscode.markdown.editor');
  s.add('notes.TOML');
  s.add('backup.TAR.GZ');
  s.add('other.md', 'other.editor');
  s.add('edited.md').isDirty = true;
  s.add('file.pdf');
  s.add('source.html');
  s.add('readme.txt');
  s.add('rev.png', 'fileEditor.imageDetails.viewer', s.right, 'git');
  s.add('draft.md', 'fileEditor.markdownViewer', s.right);
  await wait(400);
  assert.deepEqual(s.models.sort(), ['/folder/notes.TOML', '/folder/notes.md']);
  assert.deepEqual(s.reads.sort(), ['/folder/backup.TAR.GZ', '/folder/photo.PNG']);
});

test('overwrites, replacements, closes and edits invalidate speculative data', async t => {
  const s = session(t);
  const [a, b, c, d, e] = ['a.png','b.pdf','c.rar','d.svg','e.pptx'].map(name => s.add(name));
  s.start();
  await wait(400);
  assert.equal(s.watchers.size, 1);
  s.stats.set(a.input.uri.path, { size: 3, ctime: 1, mtime: 9 });
  const [watcher] = s.watchers;
  watcher.create(b.input.uri);
  watcher.delete(c.input.uri);
  e.isDirty = true;
  s.change({ closed: [d], changed: [e] });
  for (const tab of [a,b,c,d,e]) assert.equal(await takePreloaded(tab.input.uri), undefined);
  assert.equal(s.watchers.size, 0);
});

test('in-flight reads are shared and manual switches are never undone', async t => {
  const s = session(t);
  const other = s.add('other.jpg');
  const next = s.add('next.jpg');
  let complete;
  s.workspace.fs.readFile = uri => uri === next.input.uri
    ? new Promise(resolve => { complete = resolve; }) : Promise.resolve(new Uint8Array(3));
  s.start();
  await wait(400);
  s.left.activeTab = next;
  s.change({ changed: [next, other] });
  const read = takePreloaded(next.input.uri);
  complete(new Uint8Array([7, 8, 9]));
  assert.deepEqual([...(await read)], [7, 8, 9]);
  assert.equal(s.left.activeTab, next);
  s.dispose();
  assert.equal(await takePreloaded(other.input.uri), undefined);
});

test('single failures and oversized files leave other tabs usable', async t => {
  const s = session(t);
  s.add('huge.zip');
  s.stats.set('/folder/huge.zip', { size: 128 * 1024 * 1024 });
  s.add('missing.pdf');
  const ok = s.add('ok.csv');
  const original = s.workspace.fs.readFile;
  s.workspace.fs.readFile = async uri => {
    if (uri.path.endsWith('missing.pdf')) throw Error('gone');
    return original(uri);
  };
  s.start();
  await wait(400);
  assert.deepEqual(s.reads, ['/folder/ok.csv']);
  assert.ok(await takePreloaded(ok.input.uri));
  assert.equal(s.watchers.size, 0);
});

test('late groups prepare first views before clicks and discard edits and replaced files', async t => {
  const rendered = [];
  const s = session(t, { renderer: {
    async render(input, valid) {
      assert.ok(valid());
      rendered.push(input.ext);
      return { html: input.text || input.ext, cost: 50 };
    },
    dispose() {}
  } });
  const focus = s.left.activeTab = s.add('last.png');
  const models = new Map();
  s.workspace.openTextDocument = async uri => {
    const doc = { uri, version: 1, getText: () => '# ' + uri.path };
    models.set(uri, doc);
    return doc;
  };
  s.start();
  await wait(310);
  const tabs = ['new.md', 'page.html', 'photo.png', 'edited.pdf'].map(name => s.add(name, undefined, s.right, 'vscode-remote'));
  s.change({ opened: tabs });
  await wait(100);
  assert.deepEqual(rendered.sort(), ['html', 'md', 'pdf', 'png']);
  assert.equal(s.left.activeTab, focus);
  const [md, html, png, pdf] = tabs.map(tab => tab.input.uri);
  const changed = models.get(html);
  changed.version++;
  assert.equal(takeTextPreview(changed), undefined);
  assert.equal(takeTextPreview(models.get(md)).html, '# /folder/new.md');
  assert.equal(takeTextPreview(models.get(md)), undefined);
  const [watcher] = s.watchers;
  watcher.change(pdf);
  assert.equal(await takeRestored(pdf), undefined);
  const photo = await takeRestored(png);
  assert.deepEqual([...photo.bytes], [1, 2, 3]);
  assert.equal(photo.frame.html, 'png');
  assert.equal(await takeRestored(png), undefined);
  assert.equal(s.watchers.size, 0);
});

test('a click can use bytes immediately while its preview is still rendering', async t => {
  let finish;
  const s = session(t, { renderer: {
    render() { return new Promise(resolve => { finish = resolve; }); },
    dispose() {}
  } });
  const tab = s.add('early.pdf');
  s.start();
  await wait(310);
  assert.equal(typeof finish, 'function');
  const early = await takeRestored(tab.input.uri);
  assert.equal(early.frame, undefined);
  assert.deepEqual([...early.bytes], [1, 2, 3]);
  finish({ html: 'late', cost: 8 });
  await wait(0);
  assert.equal(await takeRestored(tab.input.uri), undefined);
  assert.equal(s.watchers.size, 0);
});

test('disabled and disposed sessions skip background work', async t => {
  for (const enabled of [false, true]) {
    const s = session(t, { enabled });
    s.add('test.md');
    s.add('test.png');
    s.start();
    if (enabled) s.dispose();
    await wait(370);
    assert.deepEqual([s.models, s.reads], [[], []]);
  }
});
