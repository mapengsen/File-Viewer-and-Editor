// Snapshot tabs before registering providers so we never reopen recently closed
// files or add tabs the user opens during startup to the preload queue.
function prepareRestoredTabs(vscode, context) {
  const { tabGroups } = vscode.window;
  const enabled = () => vscode.workspace.getConfiguration('fileEditor').get('preloadRestoredTabs', true);
  if (!enabled()) return () => {};

  const types = new Set(context.extension.packageJSON.contributes.customEditors.map(editor => editor.viewType));
  const ours = tab => tab?.input instanceof vscode.TabInputCustom && types.has(tab.input.viewType);
  const focused = tabGroups.activeTabGroup;
  const first = focused.activeTab;
  const canRestore = tab => !tab?.isDirty && (ours(tab) || tab?.input instanceof vscode.TabInputText);
  if (!canRestore(first)) return () => {};

  const groups = tabGroups.all.map(group => ({
    group, original: group.activeTab, column: group.viewColumn,
    tabs: group.tabs.filter(tab => !tab.isActive && ours(tab) && !tab.isDirty)
  })).filter(({ original, tabs }) => tabs.length && canRestore(original))
    .sort((a, b) => Number(a.group === focused) - Number(b.group === focused));
  if (!groups.length) return () => {};

  let stopped = false;
  let expected;
  let timer;
  const stop = () => {
    stopped = true;
    clearTimeout(timer);
    listener.dispose();
  };
  const listener = tabGroups.onDidChangeTabs(event => {
    if (event.opened.length || event.closed.length || event.changed.some(tab =>
      tab.isDirty || (tab.isActive && tab !== expected && !groups.some(item => item.original === tab)))) stop();
  });
  context.subscriptions.push({ dispose: stop });

  const show = async (tab, column, preserveFocus = true) => {
    expected = tab;
    const type = ours(tab) ? tab.input.viewType : 'default';
    await vscode.commands.executeCommand('vscode.openWith', tab.input.uri, type, {
      viewColumn: column, preserveFocus, preview: tab.isPreview
    });
  };
  async function run() {
    for (const { group, original, column, tabs } of groups) {
      if (stopped || group.activeTab !== original || tabGroups.activeTabGroup !== focused) return;
      expected = original;
      const unchanged = () => tabGroups.all.includes(group) &&
        group.viewColumn === column && group.tabs.includes(original) && group.activeTab === expected;
      try {
        // Inactive opens only restore the tab header. Wait for each editor pane
        // before moving on so its retained webview actually starts rendering.
        for (const tab of tabs) {
          if (stopped || !enabled() || !unchanged() || expected.isDirty) return;
          if (!group.tabs.includes(tab) || tab.isDirty || !ours(tab)) continue;
          await show(tab, column);
        }
      } finally {
        if (!stopped && unchanged() && expected !== original && !expected.isDirty) {
          await show(original, column);
          // Opening a webview in a split can activate its group despite preserveFocus.
          if (!stopped && group !== focused && tabGroups.activeTabGroup === group &&
              group.activeTab === original && focused.activeTab === first && tabGroups.all.includes(focused)) {
            await show(first, focused.viewColumn, false);
          }
        }
      }
    }
  }
  return () => {
    if (!stopped) timer = setTimeout(() => {
      void run().catch(error => console.warn('Unable to preload restored tabs', error)).finally(stop);
    }, 300);
  };
}

module.exports = { prepareRestoredTabs };
