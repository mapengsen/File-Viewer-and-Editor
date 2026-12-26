// VS Code restores editor headers before it creates their webviews. Resolve
// restored text and built-in preview tabs against the same selectors as Open With.
function editorForTab(vscode, editors, tab) {
  const input = tab?.input;
  if (input instanceof vscode.TabInputCustom) {
    if (editors.some(editor => editor.viewType === input.viewType)) return input.viewType;
    if (!['imagePreview.previewEditor', 'vscode.markdown.editor'].includes(input.viewType)) return;
  } else if (!(input instanceof vscode.TabInputText)) return;

  const { uri } = input;
  if (!['file', 'vscode-remote'].includes(uri.scheme)) return;
  const name = uri.path.split('/').pop().toLowerCase();
  const matches = editors.filter(editor => editor.selector.some(({ filenamePattern }) =>
    filenamePattern.startsWith('*.') && name.endsWith(filenamePattern.slice(1).toLowerCase())));
  if (!matches.length) return;

  const associations = vscode.workspace.getConfiguration('workbench', uri).get('editorAssociations', {});
  const configured = Object.entries(associations).find(([pattern]) => {
    const glob = pattern.toLowerCase().replace(/^\*\*\//, '');
    return glob === name || (glob.startsWith('*.') && name.endsWith(glob.slice(1)));
  });
  if (configured) return matches.find(editor => editor.viewType === configured[1])?.viewType;
  return (matches.find(editor => editor.priority === 'default') ?? matches[0]).viewType;
}

function prepareRestoredTabs(vscode, context) {
  const { tabGroups } = vscode.window;
  const enabled = () => vscode.workspace.getConfiguration('fileEditor').get('preloadRestoredTabs', true);
  const editors = context.extension.packageJSON.contributes.customEditors;
  let stopped = false;
  let timer;
  let listener;
  function stop() {
    stopped = true;
    clearTimeout(timer);
    listener?.dispose();
  }
  context.subscriptions.push({ dispose: stop });

  async function run() {
    const focused = tabGroups.activeTabGroup;
    const first = focused.activeTab;
    const canShow = tab => tab?.input instanceof vscode.TabInputCustom || tab?.input instanceof vscode.TabInputText;
    if (!canShow(first)) return;
    const all = tabGroups.all.flatMap(group => group.tabs);
    function target(tab) {
      if (tab.isDirty) return;
      const type = editorForTab(vscode, editors, tab);
      if (!type) return;
      const replace = type !== tab.input.viewType;
      // Reopening by resource is ambiguous if the file has a second editor.
      if (replace && all.some(t => t !== tab && t.input?.uri?.toString() === tab.input.uri.toString())) return;
      return { tab, type, replace };
    }
    const groups = tabGroups.all.filter(group => canShow(group.activeTab) && !group.activeTab.isDirty)
      .map(group => ({
        group, original: group.activeTab, column: group.viewColumn,
        tabs: group.tabs.filter(tab => !tab.isActive).map(target).filter(Boolean),
        active: target(group.activeTab)
      })).filter(({ tabs, active }) => tabs.length || active?.replace)
      .sort((a, b) => Number(a.group === focused) - Number(b.group === focused));

    let expected;
    const matches = tab => tab === expected?.tab || (expected?.replace &&
      tab?.input?.viewType === expected.type && tab.input.uri.toString() === expected.tab.input.uri.toString());
    listener = tabGroups.onDidChangeTabs(event => {
      // Reopen emits an open and a close for the same URI. All other user
      // navigation takes precedence over the preload queue.
      if (event.opened.some(tab => !matches(tab)) ||
          event.closed.some(tab => !expected?.replace || tab !== expected.tab) ||
          event.changed.some(tab => tab.isActive && (!matches(tab) || tab.isDirty))) stop();
    });

    async function show(item, column, preserveFocus = true) {
      expected = item;
      const { tab, type, replace } = item;
      if (replace) {
        // openWith would create an extra tab beside an existing text editor.
        await vscode.commands.executeCommand('reopenActiveEditorWith', type, tab.input.uri);
      } else {
        await vscode.commands.executeCommand('vscode.openWith', tab.input.uri, type, {
          viewColumn: column, preserveFocus, preview: tab.isPreview
        });
      }
    }
    const existing = tab => ({ tab, type: tab.input.viewType ?? 'default' });
    for (const { group, original, column, tabs, active } of groups) {
      if (stopped || group.activeTab !== original || tabGroups.activeTabGroup !== focused) return;
      let current = original;
      const unchanged = () => !stopped && tabGroups.all.includes(group) && group.viewColumn === column &&
        group.tabs.includes(original) && group.activeTab === current && !current.isDirty;
      for (const item of tabs) {
        if (!enabled() || !unchanged()) break;
        if (!group.tabs.includes(item.tab) || item.tab.isDirty) continue;
        try {
          await show(item, column);
        } catch (error) {
          console.warn('Unable to preload tab', error);
        }
        if (matches(group.activeTab)) current = group.activeTab;
      }
      if (!unchanged()) return;
      // Convert the original tab last so the selected file and tab order survive.
      if (active?.replace && enabled()) await show(active, column);
      else if (current !== original) await show(existing(original), column);
      if (!stopped && group !== focused && tabGroups.activeTabGroup === group &&
          focused.activeTab === first && tabGroups.all.includes(focused)) {
        await show(existing(first), focused.viewColumn, false);
      }
    }
  }

  // Snapshot after registration, not during activation: the tab list may
  // still be empty when the first custom editor activates the extension.
  return () => {
    if (stopped || !enabled()) return;
    const deadline = Date.now() + 10000;
    const start = () => {
      if (stopped || !enabled()) return;
      if (!tabGroups.activeTabGroup?.activeTab && Date.now() < deadline) {
        timer = setTimeout(start, 300);
        return;
      }
      void run().catch(error => console.warn('Unable to preload restored tabs', error)).finally(stop);
    };
    timer = setTimeout(start, 300);
  };
}

module.exports = { prepareRestoredTabs };
