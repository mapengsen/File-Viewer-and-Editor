const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { runInNewContext } = require('node:vm');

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
  const panel = {
    visible: true,
    onDidChangeViewState(fn) { events.visibility = fn; return { dispose() {} }; },
    onDidDispose(fn) { events.close = fn; },
  };
  const vscode = {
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
  mod.exports.watchFile(panel, uri, refresh);
  await new Promise(resolve => setImmediate(resolve));
  return { uri, stat, panel, events, delay: () => timer?.ms, tick: async () => {
    const { fn } = timer;
    timer = undefined;
    await fn();
  } };
}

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
