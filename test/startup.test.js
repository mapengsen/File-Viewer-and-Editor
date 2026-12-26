const { test } = require('node:test');
const assert = require('node:assert/strict');
const { setTimeout: wait } = require('node:timers/promises');
const { prepareRestoredTabs } = require('../src/startup');

class TabInputText {
  constructor(uri) { this.uri = uri; }
}
class TabInputCustom {
  constructor(uri, viewType) { Object.assign(this, { uri, viewType }); }
}

function session({ enabled = true, interrupt = false, associations = {} } = {}) {
  const calls = [];
  const group = { tabs: [], viewColumn: 1 };
  const split = { tabs: [], viewColumn: 2 };
  function add(target, uri, type, dirty = false) {
    const tab = {
      input: type ? new TabInputCustom(uri, type) : new TabInputText(uri),
      get isActive() { return target.activeTab === tab; },
      isDirty: dirty, isPreview: false
    };
    target.tabs.push(tab);
    return tab;
  }
  const first = group.activeTab = add(group, 'file.txt');
  add(group, 'photo.png', 'fileEditor.imageDetails.viewer');
  add(group, 'source.txt');
  add(group, 'foreign.md', 'other.extension');
  add(group, 'dirty.md', 'fileEditor.markdownViewer', true);
  const second = split.activeTab = add(split, 'slides.pptx', 'fileEditor.powerpoint');
  add(split, 'notes.md', 'fileEditor.markdownViewer');
  const other = add(split, 'user.txt');
  let listener;
  const tabGroups = {
    activeTabGroup: group, all: [group, split],
    onDidChangeTabs(fn) { listener = fn; return { dispose() { listener = undefined; } }; }
  };
  const vscode = {
    window: { tabGroups }, TabInputCustom, TabInputText,
    workspace: { getConfiguration: () => ({ get: key => key === 'editorAssociations' ? associations : enabled }) },
    commands: { async executeCommand(command, uri, type, options) {
      if (command === 'reopenActiveEditorWith') {
        const resource = type;
        const target = tabGroups.all.find(g => g.tabs.some(t => t.input.uri === resource));
        calls.push([command, resource.path, uri, target.viewColumn]);
        const index = target.tabs.findIndex(t => t.input.uri === resource);
        const old = target.tabs[index];
        const replacement = add(target, resource, uri);
        target.tabs.pop();
        target.tabs[index] = replacement;
        listener?.({ opened: [replacement], closed: [], changed: [] });
        listener?.({ opened: [], closed: [old], changed: [] });
        tabGroups.activeTabGroup = target;
        target.activeTab = replacement;
        listener?.({ opened: [], closed: [], changed: [replacement] });
        return;
      }
      calls.push([command, uri, type, options.viewColumn]);
      const target = tabGroups.all[options.viewColumn - 1];
      tabGroups.activeTabGroup = target;
      target.activeTab = target.tabs.find(tab => tab.input.uri === uri);
      listener?.({ changed: [target.activeTab], opened: [], closed: [] });
      if (interrupt) {
        target.activeTab = other;
        listener?.({ changed: [other], opened: [], closed: [] });
      }
    } }
  };
  const context = { extension: { packageJSON: require('../package.json') }, subscriptions: [] };
  const start = prepareRestoredTabs(vscode, context);
  return { start, calls, group, split, first, second, other, tabGroups, context, add };
}

test('preloads restored custom tabs and restores both split selections and focus', async () => {
  const { start, calls, group, split, first, second, tabGroups } = session();
  start();
  await wait(380);
  assert.deepEqual(calls.map(call => call[1]), ['notes.md', 'slides.pptx', 'file.txt', 'photo.png', 'file.txt']);
  assert.deepEqual(calls[0], ['vscode.openWith', 'notes.md', 'fileEditor.markdownViewer', 2]);
  assert.equal(tabGroups.activeTabGroup, group);
  assert.equal(group.activeTab, first);
  assert.equal(split.activeTab, second);
});

function file(path, scheme = 'file') {
  return { path, scheme, toString() { return scheme + ':' + path; } };
}

test('restores mixed text, built-in image and custom editors in place, including the original active tab', async () => {
  const { start, group, add, calls, tabGroups } = session();
  tabGroups.all = [group];
  group.tabs = [];
  add(group, file('/work/notes.MD', 'vscode-remote'));
  group.activeTab = add(group, file('/work/fig1.png'), 'imagePreview.previewEditor');
  add(group, file('/work/fig2.png'), 'fileEditor.imageDetails.viewer');
  add(group, file('/work/plan.markdown'));
  const before = group.tabs.map(t => t.input.uri);
  start();
  await wait(380);
  assert.deepEqual(group.tabs.map(t => t.input.uri), before);
  assert.equal(group.activeTab, group.tabs[1]);
  assert.deepEqual(group.tabs.map(t => t.input.viewType), [
    'fileEditor.markdownViewer', 'fileEditor.imageDetails.viewer',
    'fileEditor.imageDetails.viewer', 'fileEditor.markdownViewer'
  ]);
  assert.equal(calls.filter(c => c[0] === 'reopenActiveEditorWith').length, 3);
});

test('waits for late tab restoration and respects associations, unsaved edits and existing duplicate views', async () => {
  const { start, group, add, calls, tabGroups } = session({
    associations: { '*.svg': 'fileEditor.svgEditor', '*.md': 'default' }
  });
  tabGroups.all = [group];
  group.tabs = [];
  group.activeTab = undefined;
  start();
  await wait(350);
  group.activeTab = add(group, 'source.txt');
  add(group, file('/notes.md'));
  add(group, file('/dirty.html'), undefined, true);
  add(group, file('/draft.toml', 'untitled'));
  add(group, file('/same.html'));
  add(group, file('/same.html'), 'other.extension');
  add(group, file('/photo.svg'), 'imagePreview.previewEditor');
  await wait(340);
  assert.deepEqual(calls, [
    ['reopenActiveEditorWith', '/photo.svg', 'fileEditor.svgEditor', 1],
    ['vscode.openWith', 'source.txt', 'default', 1]
  ]);
});

test('manual tab selection stops startup navigation', async () => {
  const { start, calls, split, other } = session({ interrupt: true });
  start();
  await wait(380);
  assert.equal(calls.length, 1);
  assert.equal(split.activeTab, other);
});

test('disabled and disposed startup queues do not open any tabs', async () => {
  const disabled = session({ enabled: false });
  const disposed = session();
  disabled.start();
  disposed.start();
  disposed.context.subscriptions.forEach(item => item.dispose());
  await wait(380);
  assert.deepEqual(disabled.calls, []);
  assert.deepEqual(disposed.calls, []);
});
