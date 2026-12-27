const vscode = require('vscode');

function notificationsEnabled() {
  return vscode.workspace.getConfiguration('fileEditor').get('notifications', false) === true;
}

// Passive messages only. Keep confirmation dialogs on the normal VS Code API.
const notify = {
  info(message) {
    if (notificationsEnabled()) return vscode.window.showInformationMessage(message);
  },
  warn(message) {
    if (notificationsEnabled()) return vscode.window.showWarningMessage(message);
    console.warn('[File Viewer and Editor]', message);
  },
  error(message) {
    if (notificationsEnabled()) return vscode.window.showErrorMessage(message);
    console.error('[File Viewer and Editor]', message);
  },
};

module.exports = { notificationsEnabled, notify };
