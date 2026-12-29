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

test('Markdown numbers, mark dots and insert buttons have equal compact gaps', browserOptions, async t => {
  const content = Array.from({ length: 120 }, (_, i) => 'Paragraph ' + (i + 1)).join('\n\n');
  const page = await openMarkdown(t, content);
  const paragraph = '.vditor-wysiwyg .vditor-reset > p';
  await page.waitForSelector(paragraph, { visible: true });
  await page.evaluate(() => document.fonts.ready);
  for (const number of [5, 12, 120]) {
    const { x, y } = await page.$$eval(paragraph, (rows, index) => {
      const row = rows[index];
      row.scrollIntoView({ block: 'center' });
      const rect = row.getBoundingClientRect();
      return { x: rect.left + 30, y: rect.top + rect.height / 2 };
    }, number - 1);
    await page.mouse.click(x, y);
    await page.keyboard.press('F9');
    await page.mouse.move(x + 4, y);
    const dot = '.markdown-line-mark__gutter-dot';
    await page.waitForSelector(dot, { visible: true });
    await page.waitForSelector('.vditor-block-handle--visible button', { visible: true });
    const gaps = await page.$eval(dot, (mark, number) => {
      const line = Array.from(document.querySelectorAll('.vditor-line-numbers__item'))
        .find(item => item.textContent === String(number));
      const range = document.createRange();
      range.selectNodeContents(line);
      const button = document.querySelector('.vditor-block-handle--visible button');
      const rect = mark.getBoundingClientRect();
      return [rect.left - range.getBoundingClientRect().right, button.getBoundingClientRect().left - rect.right];
    }, number);
    assert.ok(gaps.every(gap => Math.abs(gap - 3) < 0.25), 'Line ' + number + ' gaps ' + gaps);
    await page.click(dot);
    await page.waitForSelector(dot, { hidden: true });
  }
});

test('Markdown gutter marks the pointed line without changing a different selection', browserOptions, async t => {
  const page = await openMarkdown(t, 'Keep this selection.\n\nOther text.\n\nMark this line.');
  const root = '.vditor-wysiwyg .vditor-reset';
  const preview = '.markdown-line-marks > .file-line-mark-preview';
  const marked = '.markdown-line-mark__gutter-dot';
  await page.waitForSelector(root + ' p', { visible: true });
  await page.waitForFunction(() => document.querySelectorAll('.vditor-line-numbers__item').length >= 3);
  const point = await page.evaluate(selector => {
    const editor = document.querySelector(selector);
    const rows = editor.querySelectorAll('p');
    editor.focus();
    getSelection().selectAllChildren(rows[0]);
    const numbers = document.querySelector('.vditor-line-numbers');
    const rect = rows[2].getBoundingClientRect();
    return { x: numbers.getBoundingClientRect().right + 6, y: rect.top + rect.height / 2 };
  }, root);
  await page.mouse.move(point.x, point.y);
  await page.waitForSelector(preview, { visible: true });
  assert.equal(await page.$(marked), null);
  await page.mouse.click(point.x, point.y);
  await page.waitForSelector(marked, { visible: true });
  assert.equal(await page.evaluate(() => getSelection().toString()), 'Keep this selection.');
  const pos = await page.$eval(marked, dot => {
    const rect = dot.getBoundingClientRect();
    return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
  });
  assert.ok(Math.abs(pos.x - point.x) < 1 && Math.abs(pos.y - point.y) < 2);
  await page.mouse.click(point.x, point.y);
  await page.waitForSelector(marked, { hidden: true });
  await page.click('[data-line-mark-button]');
  await page.waitForSelector(marked, { visible: true });
  assert.ok(await page.$eval(marked, dot => dot.getBoundingClientRect().top) < point.y - 25);
  await page.keyboard.press('F9');
  await page.waitForSelector(marked, { hidden: true });
});
