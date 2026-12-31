const vscode = require('vscode');
const { notify } = require('./notifications');

// Shared by the main extension and both bundled integrations. A URI can be
// open in more than one group or viewer, so keep the actual panel as the key.
const panels = new Map();

function bindRefresh(panel, uri, reload) {
  let pending;
  const current = () => panels.has(panel);
  const run = () => {
    if (pending) return pending;
    const chinese = vscode.env.language.startsWith('zh');
    pending = Promise.resolve().then(async () => {
      if (!current()) return false;
      if (await reload(current) === false) {
        if (current()) void notify.warn(chinese
          ? '暂时无法刷新。请先完成加载或保存修改。'
          : 'Wait for loading to finish or save your edits before refreshing.');
        return false;
      }
      return true;
    }).catch(error => {
      if (current()) void notify.error(
        (chinese ? '刷新失败 · ' : 'Refresh failed · ') + error.message);
      return false;
    }).finally(() => { pending = undefined; });
    return pending;
  };
  panels.set(panel, { uri, run });
  panel.onDidDispose(() => panels.delete(panel));
  return run;
}

function activeWebviewUri() {
  for (const [panel, entry] of panels) {
    if (panel.active) return entry.uri;
  }
  return undefined;
}

function refreshFile(resource) {
  let visible;
  for (const [panel, entry] of panels) {
    if (resource instanceof vscode.Uri && entry.uri.toString() !== resource.toString()) continue;
    if (panel.active) return entry.run();
    if (panel.visible && resource instanceof vscode.Uri) visible = entry;
  }
  return visible?.run() ?? false;
}

// Watch the directory: many tools replace the inode with a temporary file.
// Filter in code so brackets and other glob characters in names stay literal.
function watchFile(panel, uri, refresh) {
  let revision = 0;
  let manual = false;
  const run = bindRefresh(panel, uri, async current => {
    // Invalidate any previous read. Changes during this read still queue a check.
    revision++;
    manual = true;
    try {
      return await refresh(current, true);
    } finally {
      manual = false;
    }
  });
  if (['git', 'untitled'].includes(uri.scheme)) return run;
  const key = value => process.platform === 'win32' && value.scheme === 'file'
    ? value.fsPath.toLowerCase() : value.path;
  const watcher = vscode.workspace.createFileSystemWatcher(
    new vscode.RelativePattern(vscode.Uri.joinPath(uri, '..'), '*')
  );
  let disposed = false;
  let running = false;
  let pending = false;
  let stamp;
  let retry = 0;
  let timer;

  function schedule(delay) {
    clearTimeout(timer);
    if (!disposed && panel.visible && !running) timer = setTimeout(check, delay);
  }

  function changed(file) {
    if (uri.scheme !== file.scheme || uri.authority !== file.authority || key(uri) !== key(file)) return;
    pending = true;
    revision++;
    retry = 0;
    schedule(100);
  }

  async function check() {
    if (disposed || running || !panel.visible) return;
    running = true;
    const seen = revision;
    const current = () => !disposed && !manual && panel.visible && seen === revision;
    try {
      const stat = await vscode.workspace.fs.stat(uri);
      if (!current()) return;
      const next = [stat.mtime, stat.ctime, stat.size].join(':');
      if (pending || (stamp !== undefined && stamp !== next)) {
        pending = true;
        // A change event counts even when timestamps and byte length are identical.
        if (await refresh(current, false, stat) === false || !current()) return;
      }
      stamp = next;
      pending = false;
      retry = 0;
    } catch (error) {
      // A rename can briefly leave no readable file. Keep the last good preview.
      pending = true;
      if (retry === 3 && error.code !== 'FileNotFound') console.warn('File preview refresh failed', error);
    } finally {
      running = false;
      // Visible panels also check metadata in case a remote watcher dropped an event.
      const delay = pending && retry < 3 ? 250 : 2000;
      if (pending && seen === revision) retry++;
      schedule(seen !== revision ? 100 : delay);
    }
  }

  watcher.onDidChange(changed);
  watcher.onDidCreate(changed);
  watcher.onDidDelete(changed);
  const visibility = panel.onDidChangeViewState(() => schedule(0));
  panel.onDidDispose(() => {
    disposed = true;
    clearTimeout(timer);
    visibility.dispose();
    watcher.dispose();
  });
  void check();
  return run;
}

// Both integration bundles import this module from the extension host.
const { takePreloaded, takeRestored, takeTextPreview } = require('./startup');
const { withFirstFrame } = require('./preview');

async function readPreviewFile(uri) {
  return await takePreloaded(uri) ?? vscode.workspace.fs.readFile(uri);
}

module.exports = { watchFile, bindRefresh, refreshFile, activeWebviewUri, readPreviewFile, takePreloaded, takeRestored, takeTextPreview, withFirstFrame };
