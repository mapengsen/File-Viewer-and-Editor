const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { runInNewContext } = require('node:vm');

function load(source, dependencies, console) {
  const module = {};
  runInNewContext(readFileSync(require.resolve(source), 'utf8'), {
    module, require: id => dependencies[id], console,
  });
  return module.exports;
}

test('popup notifications default to off and follow settings in an open editor', () => {
  const settings = require('../package.json').contributes.configuration;
  const config = [settings].flat().find(group => group.properties['fileEditor.notifications']);
  assert.equal(config.properties['fileEditor.notifications'].default, false);
  const shown = [], logged = [], messages = [];
  let enabled, changed, ready, visibility;
  const disposable = { dispose() {} };
  const vscode = {
    workspace: {
      getConfiguration: section => ({
        get(key, fallback) {
          assert.equal(section, 'fileEditor');
          return key === 'notifications' ? enabled ?? fallback : fallback;
        },
      }),
      onDidChangeConfiguration(fn) { changed = fn; return disposable; },
    },
    window: {
      showInformationMessage: msg => shown.push(msg),
      showWarningMessage: msg => shown.push(msg),
      showErrorMessage: msg => shown.push(msg),
    },
  };
  const log = (_, msg) => logged.push(msg);
  const notifications = load('../src/notifications', { vscode }, { warn: log, error: log });
  const { bindShortcutSettings } = load('../src/shortcut-settings', { vscode, './notifications': notifications });
  const panel = {
    visible: true,
    webview: {
      onDidReceiveMessage(fn) { ready = fn; return disposable; },
      postMessage(msg) { messages.push(msg.notifications); },
    },
    onDidChangeViewState(fn) { visibility = fn; return disposable; },
    onDidDispose() {},
  };
  const send = () => {
    notifications.notify.info('copy');
    notifications.notify.warn('blocked');
    notifications.notify.error('failed');
  };
  bindShortcutSettings(panel, {});
  ready({ type: 'fileEditorShortcutsReady' });
  send();
  assert.deepEqual(shown, []);
  assert.deepEqual(logged, ['blocked', 'failed']);
  const event = { affectsConfiguration: key => key === 'fileEditor.notifications' };
  enabled = true;
  changed(event);
  send();
  assert.deepEqual(shown, ['copy', 'blocked', 'failed']);
  panel.visible = false;
  enabled = false;
  changed(event);
  panel.visible = true;
  visibility();
  assert.deepEqual(messages, [false, true, false]);
});
