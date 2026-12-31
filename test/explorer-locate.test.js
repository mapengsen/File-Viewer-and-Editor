const { test } = require('node:test');
const assert = require('node:assert/strict');
const { registerExplorerLocate } = require('../src/explorer-locate');
const { contributes } = require('../package.json');

function setup({ language = 'zh-cn', activeTab, activeTextEditor, fallbackUri } = {}) {
  const subscriptions = [];
  const item = { show() { this.visible = true; }, dispose() { this.visible = false; } };
  const executed = [];
  let handler;
  let capturedPriority;
  const vscode = {
    env: { language },
    StatusBarAlignment: { Left: 1 },
    window: {
      activeTextEditor,
      tabGroups: { activeTabGroup: { activeTab } },
      createStatusBarItem(id, alignment, priority) {
        assert.equal(id, 'fileEditor.revealActiveFileInExplorer');
        assert.equal(alignment, vscode.StatusBarAlignment.Left);
        capturedPriority = priority;
        return item;
      },
    },
    commands: {
      registerCommand(id, fn) {
        assert.equal(id, item.command);
        assert.ok(contributes.commands.some(c => c.command === id));
        handler = fn;
        return { dispose() { handler = undefined; } };
      },
      async executeCommand(id, arg) {
        executed.push({ id, arg });
      },
    },
  };
  registerExplorerLocate(vscode, { subscriptions }, () => fallbackUri);
  return {
    item,
    priority: capturedPriority,
    executed,
    click: resource => handler(resource),
    close: () => subscriptions.forEach(s => s.dispose()),
  };
}

test('Locate icon appears in lower-left status bar next to auto-reveal and reveals custom editor files', async () => {
  const mdUri = { scheme: 'file', fsPath: 'f:\\docs\\notes\\guide.md' };
  const env = setup({ activeTab: { input: { uri: mdUri } } });
  assert.equal(env.item.visible, true);
  assert.equal(env.item.text, '$(target)');
  assert.equal(env.priority, 9_999);
  assert.match(env.item.tooltip, /定位.*文件夹.*展开/);

  const revealed = await env.click();
  assert.equal(revealed, true);
  assert.deepEqual(env.executed, [{ id: 'revealInExplorer', arg: mdUri }]);

  env.close();
  assert.equal(env.item.visible, false);
});

test('Locate resolves diff tabs, webview panel fallback URIs, and active text editors', async () => {
  const diffUri = { scheme: 'file', fsPath: 'f:\\repo\\app.js' };
  const diffEnv = setup({ language: 'en', activeTab: { input: { modified: diffUri } } });
  assert.match(diffEnv.item.tooltip, /Reveal the active file in Explorer/);
  assert.equal(await diffEnv.click(), true);
  assert.deepEqual(diffEnv.executed, [{ id: 'revealInExplorer', arg: diffUri }]);

  const webviewUri = { scheme: 'file', fsPath: 'f:\\repo\\page.html' };
  const webviewEnv = setup({ activeTab: { input: {} }, fallbackUri: webviewUri });
  assert.equal(await webviewEnv.click(), true);
  assert.deepEqual(webviewEnv.executed, [{ id: 'revealInExplorer', arg: webviewUri }]);

  const textUri = { scheme: 'file', fsPath: 'f:\\repo\\readme.txt' };
  const textEnv = setup({ activeTextEditor: { document: { uri: textUri } } });
  assert.equal(await textEnv.click(), true);
  assert.deepEqual(textEnv.executed, [{ id: 'revealInExplorer', arg: textUri }]);

  const emptyEnv = setup({});
  assert.equal(await emptyEnv.click(), false);
  assert.deepEqual(emptyEnv.executed, []);
});
