// VS Code supplies a webview on first display. Prepare its first frame and
// file data independently of editor activation, including in Remote SSH.
const { createRenderer } = require('./preview');
const textEditors = new Set(['fileEditor.html', 'fileEditor.markdownViewer', 'fileEditor.toml']);
const MiB = 1024 * 1024;
const cache = new Map();

function keyOf(uri) {
  return process.platform === 'win32' && uri.scheme === 'file'
    ? uri.fsPath.toLowerCase() : uri.toString();
}

function takeTextPreview(document) {
  const entry = cache.get(keyOf(document.uri));
  if (!entry?.document) return;
  entry.release();
  if (document === entry.document && document.version === entry.version && !document.isDirty) return entry.frame;
}

// A click never waits for a speculative render. Reuse in-flight reads and
// validate the file after the read in case the remote watcher missed a write.
async function takeRestored(uri) {
  const key = keyOf(uri);
  const entry = cache.get(key);
  if (!entry || entry.claimed || !entry.read) return;
  entry.claimed = true;
  try {
    const bytes = await entry.read;
    if (!bytes || cache.get(key) !== entry) return;
    const current = await entry.fs.stat(uri);
    const { size, mtime, ctime } = entry.stat;
    if (cache.get(key) === entry && current.size === size &&
        current.mtime === mtime && current.ctime === ctime) return { bytes, frame: entry.frame };
  } catch {
    // Failed speculation must never prevent the normal viewer from loading.
  } finally {
    entry.release();
  }
}

async function takePreloaded(uri) { return (await takeRestored(uri))?.bytes; }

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

function prepareRestoredTabs(vscode, context, renderer = context.extensionPath ? createRenderer() : undefined) {
  const { tabGroups } = vscode.window;
  const { workspace } = vscode;
  const editors = context.extension.packageJSON.contributes.customEditors;
  const enabled = () => workspace.getConfiguration('fileEditor').get('preloadRestoredTabs', true);
  const folders = new Map();
  const pending = new Map();
  let remaining = 192 * MiB;
  let stopped = false;
  let timer;
  let listener, configListener;

  function stop() {
    stopped = true;
    clearTimeout(timer);
    listener?.dispose();
    configListener?.dispose();
    renderer?.dispose();
    queue.length = 0;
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
    const isText = textEditors.has(type);
    if (!eligible(tab) || !enabled() || !stat.size || stat.size > remaining ||
        stat.size > (isText ? 8 : 48) * MiB) return;
    const unwatch = watch(uri, key);
    remaining -= stat.size;
    const entry = {
      fs: workspace.fs, stat, cost: stat.size,
      release() {
        if (pending.get(key) !== entry) return;
        pending.delete(key);
        if (cache.get(key) === entry) cache.delete(key);
        unwatch();
        remaining += entry.cost;
      }
    };
    const current = () => !stopped && pending.get(key) === entry && !entry.claimed;
    pending.set(key, entry);
    cache.set(key, entry);
    try {
      const ext = uri.path.split('.').pop().toLowerCase();
      let input;
      if (isText) {
        const document = await workspace.openTextDocument(uri);
        if (!document || document.isDirty || !current() || !eligible(tab)) return entry.release();
        entry.document = document;
        entry.version = document.version;
        input = { ext, text: document.getText() };
      } else {
        entry.read = workspace.fs.readFile(uri);
        const bytes = await entry.read;
        if (bytes.byteLength !== stat.size) return entry.release();
        if (!current()) return;
        input = { ext, bytes };
      }
      const frame = await renderer?.render(input, current);
      if (!current()) return;
      if (frame && frame.cost <= remaining) {
        entry.frame = frame;
        entry.cost += frame.cost;
        remaining -= frame.cost;
      } else if (isText) entry.release();
    } catch {
      entry.release();
    }
  }

  // Restored groups can arrive in batches, after the active editor is visible.
  // Scan additions during startup only. Never reopen a tab the user closed.
  const seen = new Set();
  const queue = [];
  let workers = 0, scanning = false;
  async function worker() {
    workers++;
    try {
      while (!stopped && queue.length && enabled()) {
        try { await warm(queue.shift()); }
        catch { /* A missing file must not block other restored tabs. */ }
      }
    } finally { workers--; }
  }
  function scan() {
    if (stopped || !scanning || !enabled()) return;
    const tabs = tabGroups.all.flatMap(group => group.tabs);
    for (const tab of tabs) {
      if ((tab.isActive || tab.isDirty) && tab.input?.uri) seen.add(keyOf(tab.input.uri));
    }
    for (const tab of tabs) {
      const type = editorForTab(vscode, editors, tab);
      if (!type) continue;
      const key = keyOf(tab.input.uri);
      if (seen.has(key)) continue;
      seen.add(key);
      queue.push({ tab, type });
    }
    while (workers < 2 && queue.length && !stopped && enabled()) void worker();
  }
  return () => {
    if (stopped || !enabled()) return;
    listener = tabGroups.onDidChangeTabs(({ closed, changed, opened }) => {
      for (const tab of [...closed, ...changed.filter(t => t.isDirty)]) {
        if (tab.input?.uri) pending.get(keyOf(tab.input.uri))?.release();
      }
      if (scanning && (opened?.length || changed.length)) scan();
    });
    configListener = workspace.onDidChangeConfiguration?.(event => {
      if (event.affectsConfiguration('fileEditor.preloadRestoredTabs') && !enabled()) stop();
    });
    const deadline = Date.now() + 10000;
    const ready = () => {
      if (stopped) return;
      scanning = true;
      scan();
      if (Date.now() < deadline) {
        timer = setTimeout(ready, tabGroups.all.some(g => g.tabs.length) ? 1000 : 250);
        timer.unref?.();
      } else scanning = false;
    };
    timer = setTimeout(ready, 150);
  };
}

module.exports = { prepareRestoredTabs, takePreloaded, takeRestored, takeTextPreview };
