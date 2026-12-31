const { test } = require('node:test');
const assert = require('node:assert/strict');
const { existsSync, readFileSync } = require('node:fs');
const { createRequire } = require('node:module');
const { join } = require('node:path');
const { zipSync, strToU8 } = require('fflate');

const office = join(__dirname, '../integrations/office-viewer');
const webview = join(office, 'out/webview');
const browserPath = [
  process.env.PUPPETEER_EXECUTABLE_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome', '/usr/bin/chromium',
].find(path => path && existsSync(path));

async function openViewer(t, route, payload) {
  const puppeteer = createRequire(join(office, 'package.json'))('puppeteer-core');
  const browser = await puppeteer.launch({ executablePath: browserPath, headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(7000);
  await page.setViewport({ width: 1190, height: 660 });
  const configs = { route, language: 'en', initialMessages: [{ type: 'open', content: payload }] };
  const html = readFileSync(join(webview, 'index.html'), 'utf8')
    .replace('{{csp}}', '').replace('{{configs}}', JSON.stringify(configs).replaceAll("'", '&#39;'));
  await page.evaluateOnNewDocument(() => {
    window.acquireVsCodeApi = () => ({ getState() {}, setState() {}, postMessage() {} });
  });
  await page.setRequestInterception(true);
  page.on('request', req => {
    const url = new URL(req.url());
    if (url.origin !== 'http://localhost') return req.abort();
    if (url.pathname === '/') return req.respond({ contentType: 'text/html', body: html });
    if (!url.pathname.startsWith('/assets/')) return req.abort();
    const file = join(webview, url.pathname);
    if (!existsSync(file)) return req.abort();
    const contentType = file.endsWith('.css') ? 'text/css' : file.endsWith('.js') ? 'application/javascript' : 'application/octet-stream';
    return req.respond({ contentType, body: readFileSync(file) });
  });
  await page.goto('http://localhost/');
  return page;
}

const options = {
  skip: !browserPath ? 'Set PUPPETEER_EXECUTABLE_PATH to run webview tests'
    : !existsSync(join(webview, 'index.html')) && 'Build office-viewer before testing its layout',
  timeout: 30000,
};

test('DOCX hides duplicate file info and reserves the outline gutter only while it is open', options, async t => {
  const docx = zipSync({
    '[Content_Types].xml': strToU8(`<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
      <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
      <Default Extension="xml" ContentType="application/xml"/>
      <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
    </Types>`),
    '_rels/.rels': strToU8(`<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
      <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
    </Relationships>`),
    'word/document.xml': strToU8(`<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
      <w:body><w:p><w:r><w:t>Working notes</w:t></w:r></w:p>
      <w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:left="1440" w:right="1440" w:top="1440" w:bottom="1440"/></w:sectPr>
      </w:body></w:document>`),
  });
  const page = await openViewer(t, 'word', { buffer: [...docx], fileName: 'notes.docx', readOnly: false });
  await page.waitForSelector('.layout-page', { visible: true });
  const menu = await page.$eval('[data-testid="title-bar"]', el => el.innerText);
  assert.doesNotMatch(menu, /notes/);
  assert.match(menu, /File\s*Format\s*Insert/);
  const box = async selector => (await page.waitForSelector(selector, { visible: true })).boundingBox();
  const paper = await box('.layout-page');
  assert.ok(paper.x <= 10 && paper.y - (await box('.docx-editor__scroll-container')).y <= 10);
  assert.equal(paper.width, 816);
  const caret = await box('[data-testid="caret"]');
  // A one-inch margin is 96 CSS pixels. The caret can extend a pixel past the glyphs.
  assert.ok(Math.abs(caret.x - paper.x - 96) <= 1);
  assert.ok(Math.abs(caret.y - paper.y - 96) <= 1);
  await page.setViewport({ width: 410, height: 660 });
  // Wait for the loading mask and the outline animation before testing real clicks.
  async function clickButton(selector) {
    await page.waitForFunction(selector => {
      const button = document.querySelector(selector);
      if (!button) return false;
      const { x, y, width, height } = button.getBoundingClientRect();
      return button.contains(document.elementFromPoint(x + width / 2, y + height / 2));
    }, {}, selector);
    await page.click(selector);
  }
  await clickButton('.docx-outline-toggle');
  const outline = await box('.docx-outline-nav');
  assert.ok((await box('.layout-page')).x >= outline.x + outline.width);
  await clickButton('.docx-outline-nav button');
  await page.waitForSelector('.docx-outline-nav', { hidden: true });
  assert.equal((await box('.layout-page')).x, paper.x);
  await page.mouse.click(caret.x + 2, caret.y + 8);
  await page.keyboard.type('X');
  await page.waitForFunction(() => document.querySelector('.layout-page').innerText.startsWith('XWorking notes'));
});

test('SVG opens with compact code and preview panels and no blank footer', options, async t => {
  const page = await openViewer(t, 'svg', {
    path: 'sample.svg', scheme: 'file', content: '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"/>',
  });
  const panel = await page.waitForSelector('.svg-viewer__panel--code', { visible: true });
  const { x, y, height } = await panel.boundingBox();
  assert.ok(x <= 6 && y <= 6 && y + height >= page.viewport().height - 6);
  await page.waitForSelector('.svg-viewer__panel--preview', { visible: true });
});
