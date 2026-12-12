const vscode = require('vscode');

function bindShortcutSettings(panel, uri) {
  const key = 'fileEditor.shortcuts';
  const send = () => panel.webview.postMessage({
    type: 'fileEditorShortcutSettings',
    content: vscode.workspace.getConfiguration('fileEditor', uri).get('shortcuts', {}),
  });
  const messages = panel.webview.onDidReceiveMessage(message => {
    if (['init', 'ready', 'fileEditorShortcutsReady'].includes(message?.type)) void send();
  });
  const config = vscode.workspace.onDidChangeConfiguration(event => {
    if (event.affectsConfiguration(key, uri) && panel.visible) void send();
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
