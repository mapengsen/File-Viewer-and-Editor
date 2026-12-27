const vscode = require('vscode');
const { notificationsEnabled } = require('./notifications');

function bindShortcutSettings(panel, uri) {
  const key = 'fileEditor.shortcuts';
  const send = () => panel.webview.postMessage({
    type: 'fileEditorShortcutSettings',
    notifications: notificationsEnabled(),
    content: vscode.workspace.getConfiguration('fileEditor', uri).get('shortcuts', {}),
  });
  const messages = panel.webview.onDidReceiveMessage(message => {
    if (['init', 'ready', 'images', 'fileEditorShortcutsReady'].includes(message?.type)) void send();
  });
  const config = vscode.workspace.onDidChangeConfiguration(event => {
    if ((event.affectsConfiguration(key, uri) || event.affectsConfiguration('fileEditor.notifications')) && panel.visible) void send();
  });
  const visibility = panel.onDidChangeViewState(() => {
    if (panel.visible) void send();
  });
  panel.onDidDispose(() => {
    messages.dispose();
    config.dispose();
    visibility.dispose();
  });
}

module.exports = { bindShortcutSettings };
