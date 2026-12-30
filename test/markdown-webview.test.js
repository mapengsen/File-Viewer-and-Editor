const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createRequire } = require('node:module');
const { existsSync, readFileSync } = require('node:fs');
const { join } = require('node:path');
const { pathToFileURL } = require('node:url');

const office = join(__dirname, '../integrations/office-viewer');
const browserPath = [
  process.env.PUPPETEER_EXECUTABLE_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome', '/usr/bin/chromium',
].find(path => path && existsSync(path));

const browserOptions = {
  skip: !browserPath && 'Set PUPPETEER_EXECUTABLE_PATH to run the webview test',
  timeout: 30000,
};

async function openMarkdown(t, content) {
  const puppeteer = createRequire(join(office, 'package.json'))('puppeteer-core');
  const browser = await puppeteer.launch({ executablePath: browserPath, headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  await page.setViewport({ width: 1200, height: 720 });
  const base = join(office, 'resource/markdown');
  const rootPath = pathToFileURL(base).href;
  const payload = {
    rootPath, workspaceBaseUrl: rootPath + '/', documentCacheId: 'markdown-webview-test',
    config: { language: 'en', editMode: 'wysiwyg', editorTheme: 'Auto' },
    content,
  };
  const html = readFileSync(join(base, 'index.html'), 'utf8')
    .replaceAll('{{vditorLang}}', 'en_US').replace('{{baseUrl}}', rootPath)
    .replace('{{initialOpenPayload}}', JSON.stringify(payload));
  await page.evaluateOnNewDocument(() => {
    window.acquireVsCodeApi = () => ({ postMessage() {}, getState() {}, setState() {} });
  });
  await page.setRequestInterception(true);
  page.on('request', request => {
    if (request.isNavigationRequest()) return request.respond({ contentType: 'text/html', body: html });
    return request.url().startsWith('file:') ? request.continue() : request.abort();
  });
  await page.goto(rootPath + '/index.html');
  return page;
}

test('Markdown find lets users scroll and select text after a code block match', browserOptions, async t => {
  const content = ['~~~js', 'let needle = 1;', '~~~', '', 'Selectable paragraph.\n\n'.repeat(90), 'needle'];
  const page = await openMarkdown(t, content.join('\n'));
  const body = '.vditor-wysiwyg .vditor-reset';
  await page.waitForSelector(body + ' .cm-content', { visible: true });
  await page.focus(body);
  const find = async () => {
    const mod = process.platform === 'darwin' ? 'Meta' : 'Control';
    await page.keyboard.down(mod);
    await page.keyboard.press('f');
    await page.keyboard.up(mod);
  };
  await find();
  await page.type('.vditor-find-bar__input', 'needle');
  const waitForCount = count => page.waitForFunction(expected =>
    document.querySelector('.vditor-find-bar__count').textContent === expected, {}, count);
  await waitForCount('1 / 2');
  await page.mouse.move(490, 320);
  await page.mouse.wheel({ deltaY: 600 });
  await page.waitForFunction(selector => document.querySelector(selector).scrollTop > 400, {}, body);
  const point = await page.$eval(body, editor => {
    const p = [...editor.querySelectorAll('p')].find(el => el.getBoundingClientRect().top > 200);
    const { left, top, height } = p.getBoundingClientRect();
    return { x: left + 2, y: top + height / 2 };
  });
  await page.mouse.move(point.x, point.y);
  await page.mouse.down();
  await page.mouse.move(point.x + 104, point.y, { steps: 6 });
  await page.mouse.up();
  // A content change should refresh the count without revealing the first hit again.
  await page.$eval(body, editor => {
    const p = document.createElement('p');
    p.textContent = 'another needle';
    editor.append(p);
  });
  await waitForCount('1 / 3');
  assert.ok(await page.$eval(body, el => el.scrollTop > 400));
  assert.match(await page.evaluate(() => getSelection().toString()), /Select/);
  await find();
  await page.keyboard.press('Enter');
  await waitForCount('2 / 3');
  await page.waitForFunction(selector => document.querySelector(selector).scrollTop > 1000, {}, body);
  await page.keyboard.press('Escape');
  await page.waitForSelector('.vditor-find-bar', { hidden: true });
});

test('Markdown line numbers match list markers and keep the insert button close', browserOptions, async t => {
  const content = Array.from({ length: 130 }, (_, i) => (i + 1) + '. List item ' + (i + 1)).join('\n');
  const page = await openMarkdown(t, content);
  const listItem = '.vditor-wysiwyg .vditor-reset ol > li';
  const mark = '.vditor-line-numbers__item > .file-line-mark-dot';
  await page.waitForSelector(listItem, { visible: true });
  await page.evaluate(() => document.fonts.ready);
  for (const [number, size] of [[5, 14], [12, 18], [128, 22]]) {
    await page.$eval('#vditor', (root, px) => root.style.setProperty('--editor-font-size', px + 'px'), size);
    await page.waitForFunction((selector, px) => {
      const label = document.querySelector('.vditor-line-numbers__item');
      const marker = getComputedStyle(document.querySelector(selector), '::marker');
      return label && marker.fontSize === px + 'px' && getComputedStyle(label).fontSize === marker.fontSize;
    }, {}, listItem, size);
    const { x, y } = await page.$$eval(listItem, (rows, index) => {
      const row = rows[index];
      row.scrollIntoView({ block: 'center' });
      const rect = row.getBoundingClientRect();
      return { x: rect.left + 30, y: rect.top + rect.height / 2 };
    }, number - 1);
    await page.mouse.click(x, y);
    await page.keyboard.press('F9');
    await page.mouse.move(x + 4, y);
    await page.waitForSelector(mark, { visible: true });
    await page.waitForSelector('.vditor-block-handle--visible button', { visible: true });
    const metrics = await page.$eval(mark, dot => {
      const label = dot.parentElement;
      const text = document.createRange();
      text.selectNodeContents(label.firstChild);
      const digits = text.getBoundingClientRect();
      const button = document.querySelector('.vditor-block-handle--visible button').getBoundingClientRect();
      const rect = dot.getBoundingClientRect();
      const next = label.nextElementSibling?.getBoundingClientRect();
      return {
        number: label.textContent, gap: button.left - digits.right, pointer: getComputedStyle(dot).pointerEvents,
        x: rect.x + rect.width / 2, y: rect.y + rect.height / 2, center: digits.x + digits.width / 2,
        below: rect.top >= label.getBoundingClientRect().bottom - 0.1,
        clear: !next || rect.bottom < next.top,
      };
    });
    assert.equal(metrics.number, String(number));
    assert.ok(Math.abs(metrics.gap - 3) < 0.3, 'Unexpected insert gap ' + metrics.gap);
    assert.equal(metrics.pointer, 'none');
    assert.ok(Math.abs(metrics.x - metrics.center) < 0.3 && metrics.below && metrics.clear);
    await page.mouse.click(metrics.x, metrics.y);
    assert.ok(await page.$(mark));
    await page.mouse.click(x, y);
    await page.click('[data-line-mark-button]');
    await page.waitForSelector(mark, { hidden: true });
  }
});

test('Markdown dots only indicate marks toggled by the bookmark or shortcut', browserOptions, async t => {
  const page = await openMarkdown(t, 'First line.\nSecond line.\nThird line.\n\nFourth line.');
  const root = '.vditor-wysiwyg .vditor-reset';
  const dots = '.vditor-line-numbers__item > .file-line-mark-dot';
  await page.waitForSelector(root + ' p', { visible: true });
  await page.waitForFunction(() => document.querySelectorAll('.vditor-line-numbers__item').length >= 4);
  await page.hover('.vditor-wysiwyg .vditor-reset p');
  assert.equal(await page.$('.file-line-mark-preview, .file-line-mark-dot'), null);
  await page.$eval(root, editor => {
    editor.focus();
    getSelection().selectAllChildren(editor.querySelector('p'));
  });
  await page.click('[data-line-mark-button]');
  await page.waitForFunction(selector => document.querySelectorAll(selector).length === 3, {}, dots);
  const lines = await page.$$eval(dots, marks => marks.map(dot => ({
    number: dot.parentElement.textContent,
    bottom: dot.getBoundingClientRect().bottom,
    top: dot.parentElement.getBoundingClientRect().top,
  })));
  assert.deepEqual(lines.map(line => line.number), ['1', '2', '3']);
  assert.ok(lines[0].bottom < lines[1].top && lines[1].bottom < lines[2].top);
  assert.equal(await page.$('.markdown-line-mark button'), null);
  await page.keyboard.press('F9');
  await page.waitForSelector('.markdown-line-mark, .file-line-mark-dot', { hidden: true });
});
