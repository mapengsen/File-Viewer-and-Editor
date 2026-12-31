const { test } = require('node:test');
const assert = require('node:assert/strict');
const { registerExplorerAutoReveal } = require('../src/explorer-auto-reveal');
const { contributes } = require('../package.json');

function openWindow(user, workspaceValue, language = 'zh-cn') {
  const subscriptions = [];
  const item = { show() { this.visible = true; }, dispose() { this.visible = false; } };
  let toggle, onChange;
  const vscode = {
    env: { language },
    StatusBarAlignment: { Left: 1 },
    ConfigurationTarget: { Global: 1 },
    window: {
      createStatusBarItem(id, alignment) {
        assert.equal(alignment, vscode.StatusBarAlignment.Left);
        return item;
      },
    },
    commands: {
      registerCommand(id, handler) {
        assert.equal(id, item.command);
        assert.ok(contributes.commands.some(c => c.command === id));
        toggle = handler;
        return { dispose() { toggle = undefined; } };
      },
    },
    workspace: {
      getConfiguration(section) {
        assert.equal(section, 'explorer');
        return {
          inspect(key) {
            assert.equal(key, 'autoReveal');
            return {
              defaultValue: contributes.configurationDefaults['explorer.autoReveal'],
              globalValue: user.value, workspaceValue,
            };
          },
          async update(key, value, target) {
            assert.equal(key, 'autoReveal');
            assert.equal(target, vscode.ConfigurationTarget.Global);
            user.value = value;
          },
        };
      },
      onDidChangeConfiguration(handler) {
        onChange = handler;
        return { dispose() { onChange = undefined; } };
      },
    },
  };
  registerExplorerAutoReveal(vscode, { subscriptions });
  return {
    item, click: () => toggle(),
    change: () => onChange({ affectsConfiguration: key => key === 'explorer.autoReveal' }),
    close() { subscriptions.forEach(s => s.dispose()); },
  };
}

test('Explorer starts off without writing user settings and remembers both choices across projects', async () => {
  const user = {};
  const first = openWindow(user);
  assert.equal(first.item.visible, true);
  assert.match(first.item.text, /自动展开已关/);
  assert.deepEqual(user, {});
  await first.click();
  assert.equal(user.value, true);
  assert.match(first.item.text, /自动展开已开/);
  first.close();
  assert.equal(first.item.visible, false);

  const second = openWindow(user, undefined, 'en');
  assert.match(second.item.text, /Auto Reveal On/);
  await second.click();
  assert.equal(user.value, false);
  assert.match(openWindow(user).item.text, /自动展开已关/);
});

test('the switch follows native Settings changes and preserves an existing focusNoScroll preference', async () => {
  const user = { value: 'focusNoScroll' };
  const view = openWindow(user);
  assert.match(view.item.text, /自动展开已开/);
  assert.equal(user.value, 'focusNoScroll');
  user.value = false;
  view.change();
  assert.match(view.item.text, /自动展开已关/);
  await view.click();
  assert.equal(user.value, true);
});

test('the switch changes the global preference even when a workspace pins auto reveal off', async () => {
  const user = { value: true };
  const view = openWindow(user, false);
  assert.match(view.item.text, /自动展开已开.*settings-gear/);
  assert.match(view.item.tooltip, /当前项目.*关闭/);
  await view.click();
  assert.equal(user.value, false);
  assert.match(view.item.text, /自动展开已关/);
});
