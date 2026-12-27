// VS Code only supplies a webview when a tab is shown. Warm documents and
// file data without asking the workbench to select, replace or reveal any tab.
const textEditors = new Set(['fileEditor.html', 'fileEditor.markdownViewer', 'fileEditor.toml']);
const MiB = 1024 * 1024;
const cache = new Map();

function keyOf(uri) {
  return process.platform === 'win32' && uri.scheme === 'file'
    ? uri.fsPath.toLowerCase() : uri.toString();
}

// Single use. A subsequent refresh, save or conflict check must read the disk.
// Wait for an in-flight read if a user switches tabs during startup.
async function takePreloaded(uri) {
  const key = keyOf(uri);
  const entry = cache.get(key);
  if (!entry || entry.claimed) return;
  entry.claimed = true;
  try {
    const bytes = await entry.read;
    if (!bytes || cache.get(key) !== entry) return;
    const current = await entry.fs.stat(uri);
    const { size, mtime, ctime } = entry.stat;
    if (cache.get(key) === entry && current.size === size &&
        current.mtime === mtime && current.ctime === ctime) return bytes;
  } catch {
    // Failed speculation must never prevent the normal viewer from loading.
  } finally {
    entry.release();
  }
}

function editorForTab(vscode, editors, tab) {
  const input = tab?.input;
  if (!['file', 'vscode-remote'].includes(input?.uri?.scheme)) return;
  if (input instanceof vscode.TabInputCustom) {
    if (editors.some(editor => editor.viewType === input.viewType)) return input.viewType;
    if (!['imagePreview.previewEditor', 'vscode.markdown.editor'].includes(input.viewType)) return;
  } else if (!(input instanceof vscode.TabInputText)) return;

  const { uri } = input;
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
  const { workspace } = vscode;
  const editors = context.extension.packageJSON.contributes.customEditors;
  const enabled = () => workspace.getConfiguration('fileEditor').get('preloadRestoredTabs', true);
  const folders = new Map();
  const pending = new Map();
  let remaining = 96 * MiB;
  let stopped = false;
  let timer;
  let listener;

  function stop() {
    stopped = true;
    clearTimeout(timer);
    listener?.dispose();
    for (const entry of pending.values()) entry.release();
  }
  context.subscriptions.push({ dispose: stop });

  // Observe replacements too, including same-size writes on coarse clocks.
  function watch(uri, key) {
    const parent = vscode.Uri.joinPath(uri, '..');
    const folder = keyOf(parent);
    let group = folders.get(folder);
    if (!group) {
      const watcher = workspace.createFileSystemWatcher(new vscode.RelativePattern(parent, '*'));
      const invalidate = file => pending.get(keyOf(file))?.release();
      watcher.onDidChange(invalidate);
      watcher.onDidCreate(invalidate);
      watcher.onDidDelete(invalidate);
      group = { watcher, keys: new Set() };
      folders.set(folder, group);
    }
    group.keys.add(key);
    return () => {
      group.keys.delete(key);
      if (!group.keys.size) {
        group.watcher.dispose();
        folders.delete(folder);
      }
    };
  }

  function eligible(tab) {
    return !stopped && !tab.isDirty && !tab.isActive && tabGroups.all.some(g => g.tabs.includes(tab));
  }

  async function warm({ tab, type }) {
    if (!eligible(tab)) return;
    const { uri } = tab.input;
    const key = keyOf(uri);
    const stat = await workspace.fs.stat(uri);
    if (!eligible(tab) || !enabled() || !stat.size || stat.size > remaining) return;
    if (textEditors.has(type)) {
      // Reuse VS Code's live model, including its encoding and change tracking.
      if (stat.size > 8 * MiB) return;
      remaining -= stat.size;
      await workspace.openTextDocument(uri);
      return;
    }
    if (stat.size > 32 * MiB) return;
    const unwatch = watch(uri, key);
    remaining -= stat.size;
    const entry = {
      fs: workspace.fs, stat,
      release() {
        if (pending.get(key) !== entry) return;
        pending.delete(key);
        if (cache.get(key) === entry) cache.delete(key);
        unwatch();
        remaining += stat.size;
      }
    };
    pending.set(key, entry);
    cache.set(key, entry);
    try {
      entry.read = workspace.fs.readFile(uri);
      const bytes = await entry.read;
      if (bytes.byteLength !== stat.size) entry.release();
    } catch {
      entry.release();
    }
  }

  function start() {
    if (stopped || !enabled()) return;
    const tabs = tabGroups.all.flatMap(group => group.tabs);
    const skip = new Set(tabs.filter(t => (t.isActive || t.isDirty) && t.input?.uri)
      .map(t => keyOf(t.input.uri)));
    const queue = [];
    for (const tab of tabs) {
      const type = editorForTab(vscode, editors, tab);
      if (!type) continue;
      const key = keyOf(tab.input.uri);
      if (skip.has(key)) continue;
      skip.add(key);
      queue.push({ tab, type });
    }
    if (!queue.length) return;
    listener = tabGroups.onDidChangeTabs(({ closed, changed }) => {
      for (const tab of [...closed, ...changed.filter(t => t.isDirty)]) {
        if (tab.input?.uri) pending.get(keyOf(tab.input.uri))?.release();
      }
    });
    // Bound speculative reads and release unused data even for never-visited tabs.
    timer = setTimeout(stop, 5 * 60 * 1000);
    timer.unref?.();
    async function worker() {
      while (!stopped && queue.length && enabled()) {
        try {
          await warm(queue.shift());
        } catch {
          // Missing or inaccessible restored files are handled on normal open.
        }
      }
    }
    return Promise.all([worker(), worker()]);
  }

  return () => {
    if (stopped || !enabled()) return;
    const deadline = Date.now() + 10000;
    const ready = () => {
      if (!tabGroups.all.some(group => group.tabs.length) && Date.now() < deadline) {
        timer = setTimeout(ready, 300);
        return;
      }
      start()?.catch(stop);
    };
    timer = setTimeout(ready, 300);
  };
}

module.exports = { prepareRestoredTabs, takePreloaded };
