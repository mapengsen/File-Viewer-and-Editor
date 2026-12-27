const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { runInNewContext } = require('node:vm');

function manualSetup() {
  const warnings = [];
  class Uri {
    constructor(path) { this.path = path; }
    toString() { return this.path; }
  }
  const vscode = { Uri, env: { language: 'en' }, window: {
    showWarningMessage: message => warnings.push(message),
    showErrorMessage: message => warnings.push(message),
  } };
  const mod = {};
  const notify = { warn: vscode.window.showWarningMessage, error: vscode.window.showErrorMessage };
  runInNewContext(readFileSync(require.resolve('../src/file-refresh'), 'utf8'), {
    module: mod, require: id => id === './notifications' ? { notify } : vscode,
  });
  function panel(active) {
    return { active, visible: true, onDidDispose(fn) { this.dispose = fn; } };
  }
  return { ...mod.exports, warnings, Uri, panel };
}

test('refresh targets the active viewer or the requested split, and releases closed panels', async () => {
  const { bindRefresh, refreshFile, Uri, panel } = manualSetup();
  const first = panel(true), second = panel(false), other = panel(false);
  const calls = [];
  bindRefresh(first, new Uri('one'), () => calls.push(1));
  bindRefresh(second, new Uri('one'), () => calls.push(2));
  bindRefresh(other, new Uri('two'), () => calls.push(3));
  await refreshFile(new Uri('one'));
  await refreshFile(new Uri('two'));
  first.active = false;
  second.active = true;
  await refreshFile();
  second.dispose();
  assert.equal(await refreshFile(), false);
  other.visible = false;
  assert.equal(await refreshFile(new Uri('two')), false);
  assert.deepEqual(calls, [1, 3, 2]);
});

test('manual refresh works without a watcher, coalesces clicks and recovers from blocked or failed reads', async () => {
  const { watchFile, refreshFile, warnings, Uri, panel } = manualSetup();
  const uri = new Uri('history');
  uri.scheme = 'git';
  let calls = 0;
  const run = watchFile(panel(true), uri, async (current, manual) => {
    assert.ok(current() && manual);
    if (++calls === 1) return false;
    if (calls === 2) throw new Error('read failed');
  });
  assert.deepEqual(await Promise.all([run(), refreshFile()]), [false, false]);
  assert.equal(await refreshFile(), false);
  assert.equal(await refreshFile(), true);
  assert.equal(calls, 3);
  assert.match(warnings[0], /save your edits/);
  assert.match(warnings[1], /read failed/);
});

// Drive the extension-host watcher and its clock without real filesystem races.
async function setup(refresh) {
  const uri = { scheme: 'vscode-remote', authority: 'ssh-remote+host', path: '/tmp/a[1].png' };
  const stat = { size: 18, mtime: 1, ctime: 1 };
  const events = {};
  const watcher = {
    onDidChange(fn) { events.change = fn; },
    onDidCreate(fn) { events.create = fn; },
    onDidDelete(fn) { events.delete = fn; },
    dispose() { events.closed = true; },
  };
  const dispose = [];
  events.close = () => dispose.forEach(fn => fn());
  const panel = {
    visible: true,
    onDidChangeViewState(fn) { events.visibility = fn; return { dispose() {} }; },
    onDidDispose(fn) { dispose.push(fn); },
  };
  const vscode = {
    env: { language: 'en' },
    Uri: { joinPath: () => ({ ...uri, path: '/tmp' }) },
    RelativePattern: class {},
    workspace: {
      fs: { stat: async () => {
        if (events.missing) throw new Error('Rename in progress');
        return stat;
      } },
      createFileSystemWatcher: () => watcher,
    },
  };
  let timer;
  const mod = {};
  runInNewContext(readFileSync(require.resolve('../src/file-refresh'), 'utf8'), {
    module: mod, process, require: () => vscode,
    setTimeout(fn, ms) { timer = { fn, ms }; },
    clearTimeout() { timer = undefined; },
  });
  const manual = mod.exports.watchFile(panel, uri, refresh);
  await new Promise(resolve => setImmediate(resolve));
  return { uri, stat, panel, events, manual, delay: () => timer?.ms, tick: async () => {
    const { fn } = timer;
    timer = undefined;
    await fn();
  } };
}

test('manual refresh bypasses unchanged timestamps and invalidates older automatic reads', async () => {
  const calls = [];
  let older;
  const { manual, events, uri, tick } = await setup(async (current, forced) => {
    calls.push(Boolean(forced));
    if (!forced) {
      older = current;
      await manual();
    }
  });
  await manual();
  events.change(uri);
  await tick();
  assert.deepEqual(calls, [true, false, true]);
  assert.equal(older(), false);
  events.close();
  assert.equal(await manual(), false);
});

test('coalesces replacement events even with identical timestamps and size', async () => {
  let calls = 0;
  const { events, uri, delay, tick } = await setup(() => calls++);
  events.change({ ...uri, path: '/tmp/a1.png' });
  events.change({ ...uri, authority: 'ssh-remote+other' });
  assert.equal(delay(), 2000);
  events.delete(uri);
  events.create(uri);
  events.change(uri);
  assert.equal(delay(), 100);
  await tick();
  await tick();
  assert.equal(calls, 1);
  events.close();
  assert.ok(events.closed);
  assert.equal(delay(), undefined);
});

test('checks for missed changes on visibility and retries temporarily missing files', async () => {
  let calls = 0;
  const { events, stat, panel, delay, tick } = await setup(() => calls++);
  panel.visible = false;
  events.visibility();
  assert.equal(delay(), undefined);
  stat.mtime++;
  panel.visible = true;
  events.visibility();
  await tick();
  assert.equal(calls, 1);
  events.missing = true;
  await tick();
  assert.equal(delay(), 250);
  events.missing = false;
  await tick();
  assert.equal(calls, 2);
});

test('ignores stale reads, retries blocked updates and stops after disposal', async () => {
  let calls = 0;
  const validity = [];
  const { events, uri, delay, tick } = await setup(current => {
    calls++;
    if (calls === 1) events.change(uri);
    if (calls === 2) return false;
    if (calls === 3) events.close();
    validity.push(current());
  });
  events.change(uri);
  await tick();
  assert.equal(delay(), 100);
  await tick();
  assert.equal(delay(), 250);
  await tick();
  assert.equal(calls, 3);
  assert.deepEqual(validity, [false, false]);
  assert.equal(delay(), undefined);
});
