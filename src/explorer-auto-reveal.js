const command = 'fileEditor.toggleExplorerAutoReveal';

function registerExplorerAutoReveal(vscode, context) {
  const { workspace } = vscode;
  const chinese = vscode.env.language.startsWith('zh');
  const item = vscode.window.createStatusBarItem(command, vscode.StatusBarAlignment.Left, 10_000);
  item.name = chinese ? '资源管理器目录自动展开' : 'Auto Reveal in Explorer';
  item.command = command;

  // Use the same setting as Explorer. A workspace override must not become the
  // user's preference when toggling the switch from that workspace.
  function preference() {
    const setting = workspace.getConfiguration('explorer').inspect('autoReveal');
    const value = setting.globalValue ?? setting.defaultValue;
    return { enabled: !!value, workspaceValue: setting.workspaceValue };
  }

  function render() {
    const { enabled, workspaceValue } = preference();
    const text = chinese
      ? (enabled ? '自动展开已开' : '自动展开已关')
      : (enabled ? 'Auto Reveal On' : 'Auto Reveal Off');
    item.text = (enabled ? '$(folder-opened) ' : '$(folder) ') + text;
    item.tooltip = chinese
      ? `点击${enabled ? '关闭' : '开启'}目录自动展开。开启后，打开或切换文件时，资源管理器会展开所在目录并定位文件。\n选择保存在用户设置中，所有项目共用。`
      : `Click to turn auto reveal ${enabled ? 'off' : 'on'}. When enabled, Explorer reveals the active file as you open or switch tabs.\nSaved in user settings for all projects.`;
    if (workspaceValue !== undefined) {
      item.text += ' $(settings-gear)';
      item.tooltip += chinese
        ? `\n当前项目单独设置了 explorer.autoReveal，实际为${workspaceValue ? '开启' : '关闭'}。`
        : `\nThis workspace overrides explorer.autoReveal. Auto reveal is ${workspaceValue ? 'on' : 'off'} here.`;
    }
  }

  context.subscriptions.push(
    item,
    vscode.commands.registerCommand(command, async () => {
      const { enabled } = preference();
      await workspace.getConfiguration('explorer').update('autoReveal', !enabled, vscode.ConfigurationTarget.Global);
      render();
    }),
    workspace.onDidChangeConfiguration(event => {
      if (event.affectsConfiguration('explorer.autoReveal')) render();
    })
  );
  render();
  item.show();
}

module.exports = { registerExplorerAutoReveal };
