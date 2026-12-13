const vscode = require('vscode');

// Watch the directory: many tools replace the inode with a temporary file.
// Filter in code so brackets and other glob characters in names stay literal.
function watchFile(panel, uri, refresh) {
  if (['git', 'untitled'].includes(uri.scheme)) return;
  const key = value => process.platform === 'win32' && value.scheme === 'file'
    ? value.fsPath.toLowerCase() : value.path;
  const watcher = vscode.workspace.createFileSystemWatcher(
    new vscode.RelativePattern(vscode.Uri.joinPath(uri, '..'), '*')
  );
  let disposed = false;
  let running = false;
  let pending = false;
  let revision = 0;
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
    const current = () => !disposed && panel.visible && seen === revision;
    try {
      const stat = await vscode.workspace.fs.stat(uri);
      if (!current()) return;
      const next = [stat.mtime, stat.ctime, stat.size].join(':');
      if (pending || (stamp !== undefined && stamp !== next)) {
        pending = true;
        // A change event counts even when timestamps and byte length are identical.
        if (await refresh(current) === false || !current()) return;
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
}

module.exports = { watchFile };
