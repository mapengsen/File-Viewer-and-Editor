const command = 'fileEditor.revealActiveFileInExplorer';

function activeFileUri(vscode, getFallbackUri) {
  const tab = vscode.window.tabGroups?.activeTabGroup?.activeTab;
  const input = tab?.input;
  if (input?.uri) return input.uri;
  if (input?.modified) return input.modified;
  if (input?.original) return input.original;
  const fallback = typeof getFallbackUri === 'function' ? getFallbackUri() : undefined;
  if (fallback) return fallback;
  return vscode.window.activeTextEditor?.document?.uri;
}

function registerExplorerLocate(vscode, context, getFallbackUri) {
  const chinese = vscode.env.language.startsWith('zh');
  const item = vscode.window.createStatusBarItem(command, vscode.StatusBarAlignment.Left, 9_999);
  item.name = chinese ? '定位当前文件' : 'Reveal Active File in Explorer';
  item.command = command;
  item.text = '$(target)';
  item.tooltip = chinese
    ? '定位当前打开的文件所在文件夹并在资源管理器中展开'
    : 'Reveal the active file in Explorer and expand its folder';

  context.subscriptions.push(
    item,
    vscode.commands.registerCommand(command, async resource => {
      const uri = resource?.scheme ? resource : activeFileUri(vscode, getFallbackUri);
      if (!uri) return false;
      await vscode.commands.executeCommand('revealInExplorer', uri);
      return true;
    })
  );
  item.show();
}

module.exports = { registerExplorerLocate, activeFileUri };
