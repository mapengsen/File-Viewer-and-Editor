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

test('Markdown find lets users scroll and select text after a code block match', {
  skip: !browserPath && 'Set PUPPETEER_EXECUTABLE_PATH to run the webview test',
  timeout: 30000,
}, async t => {
  const puppeteer = createRequire(join(office, 'package.json'))('puppeteer-core');
  const browser = await puppeteer.launch({ executablePath: browserPath, headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  await page.setViewport({ width: 1200, height: 720 });
  const base = join(office, 'resource/markdown');
  const rootPath = pathToFileURL(base).href;
  const payload = {
    rootPath, workspaceBaseUrl: rootPath + '/', documentCacheId: 'find-scroll-test',
    config: { language: 'en', editMode: 'wysiwyg', editorTheme: 'Auto' },
    content: ['~~~js', 'let needle = 1;', '~~~', '', 'Selectable paragraph.\n\n'.repeat(90), 'needle'].join('\n'),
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
