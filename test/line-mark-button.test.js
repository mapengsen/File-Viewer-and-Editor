const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createRequire } = require('node:module');
const { runInNewContext } = require('node:vm');

const officeRequire = createRequire(require.resolve('../integrations/office-viewer/package.json'));
const bundle = officeRequire('esbuild').buildSync({
  entryPoints: [officeRequire.resolve('./resource/line-mark-button.mjs')],
  bundle: true, write: false, format: 'cjs', platform: 'browser',
}).outputFiles[0].text;

function viewer(userAgent = 'Windows') {
  const window = new EventTarget();
  const document = new EventTarget();
  const buttons = [];
  document.documentElement = { toggleAttribute() {} };
  document.querySelectorAll = () => buttons;
  const module = {};
  runInNewContext(bundle, { module, window, document, navigator: { userAgent }, Event });
  const api = module.exports;
  function addButton(language, vditor = false) {
    const button = Object.assign(new EventTarget(), {
      dataset: {},
      classList: { contains: name => vditor && name === 'vditor-tooltipped' },
      setAttribute(name, value) { this[name] = value; },
    });
    buttons.push(button);
    return api.setupLineMarkButton(button, language);
  }
  function configure(markLine) {
    window.dispatchEvent(new MessageEvent('message', {
      data: { type: 'fileEditorShortcutSettings', content: { markLine } },
    }));
  }
  return { api, configure, addButton };
}

const keyEvent = (key, extra) => ({ key, ctrlKey: false, altKey: false, shiftKey: false, metaKey: false, ...extra });

test('the bookmark preserves selections and calls only the mounted mark handler even without a shortcut', () => {
  const { addButton, api, configure } = viewer();
  const button = addButton('zh-cn');
  assert.match(button.title, /标记.*\(F9\)/);
  assert.equal(button['aria-label'], button.title);
  assert.ok(api.isLineMarkShortcut(keyEvent('F9')));
  assert.equal(button.dispatchEvent(new Event('mousedown', { cancelable: true })), false);
  const controller = new AbortController();
  let calls = 0;
  api.onLineMarkRequest(() => calls++, controller.signal);
  button.dispatchEvent(new Event('click'));
  configure('');
  assert.match(button.title, /未设置快捷键/);
  assert.ok(!api.isLineMarkShortcut(keyEvent('F9')));
  button.dispatchEvent(new Event('click'));
  assert.equal(calls, 2);
  controller.abort();
  button.dispatchEvent(new Event('click'));
  assert.equal(calls, 2);
});

test('bookmark tooltips track live key bindings on Windows and macOS', () => {
  for (const mac of [false, true]) {
    const { addButton, api, configure } = viewer(mac ? 'Mac OS' : 'Windows');
    const markdown = addButton('en', true);
    assert.equal(markdown.title, undefined);
    assert.equal(markdown['aria-label'], 'Toggle line mark (F9)');
    configure(['mod+shift+m', 'alt+f9']);
    const expected = 'Toggle line mark (' + (mac ? 'Cmd' : 'Ctrl') + '+Shift+M / Alt+F9)';
    assert.equal(markdown['aria-label'], expected);
    assert.equal(addButton('en').title, expected);
    assert.ok(!api.isLineMarkShortcut(keyEvent('F9')));
    assert.ok(api.isLineMarkShortcut(keyEvent('m', { shiftKey: true, ctrlKey: !mac, metaKey: mac })));
    assert.ok(api.isLineMarkShortcut(keyEvent('F9', { altKey: true })));
  }
});
