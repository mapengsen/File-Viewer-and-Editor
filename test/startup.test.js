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

function session({ enabled = true, interrupt = false } = {}) {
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
  add(group, 'source.md');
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
    workspace: { getConfiguration: () => ({ get: () => enabled }) },
    commands: { async executeCommand(command, uri, type, options) {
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
  return { start, calls, group, split, first, second, other, tabGroups, context };
}

test('preloads only restored custom tabs and restores both split selections and focus', async () => {
  const { start, calls, group, split, first, second, tabGroups } = session();
  start();
  await wait(380);
  assert.deepEqual(calls.map(call => call[1]), ['notes.md', 'slides.pptx', 'file.txt', 'photo.png', 'file.txt']);
  assert.deepEqual(calls[0], ['vscode.openWith', 'notes.md', 'fileEditor.markdownViewer', 2]);
  assert.equal(tabGroups.activeTabGroup, group);
  assert.equal(group.activeTab, first);
  assert.equal(split.activeTab, second);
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
