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
  const type = { toml: 'tomlSnapshot', zip: 'data' }[route] || 'open';
  const configs = { route, documentCacheId: 'file:///work/demo.' + route, language: 'en', initialMessages: [{ type, content: payload }] };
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

test('DOCX opens with populated headings and releases the gutter when the outline is closed', options, async t => {
  const makeDocx = heading => zipSync({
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
      <w:p><w:pPr><w:pStyle w:val="Heading1"/><w:outlineLvl w:val="0"/></w:pPr><w:r><w:t>Introduction</w:t></w:r></w:p>
      ${'<w:p><w:r><w:t>More notes</w:t></w:r></w:p>'.repeat(75)}
      <w:p><w:pPr><w:pStyle w:val="Heading2"/><w:outlineLvl w:val="1"/></w:pPr><w:r><w:t>${heading}</w:t></w:r></w:p>
      ${'<w:p><w:r><w:t>More notes</w:t></w:r></w:p>'.repeat(75)}
      <w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:left="1440" w:right="1440" w:top="1440" w:bottom="1440"/></w:sectPr>
      </w:body></w:document>`),
  });
  const page = await openViewer(t, 'word', { buffer: [...makeDocx('Methods')], fileName: 'notes.docx', readOnly: false });
  await page.waitForSelector('.layout-page', { visible: true });
  const menu = await page.$eval('[data-testid="title-bar"]', el => el.innerText);
  assert.doesNotMatch(menu, /notes/);
  assert.match(menu, /File\s*Format\s*Insert/);
  const box = async selector => (await page.waitForSelector(selector, { visible: true })).boundingBox();
  const initialOutline = await box('.docx-outline-nav');
  const headings = () => page.$$eval('.docx-outline-heading-btn', buttons => buttons.map(b => b.textContent));
  const expected = ['Introduction', 'Methods'];
  assert.deepEqual(await headings(), expected, 'on first open');
  const paper = await box('.layout-page');
  assert.ok(paper.x >= initialOutline.width && paper.x - initialOutline.width <= 10);
  assert.ok(paper.y - (await box('.docx-editor__scroll-container')).y <= 10);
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
  await clickButton('.docx-outline-nav button');
  await clickButton('.docx-outline-toggle');
  const outline = await box('.docx-outline-nav');
  assert.deepEqual(await headings(), expected, 'after toggling the outline');
  assert.ok((await box('.layout-page')).x >= outline.x + outline.width);
  await clickButton('.docx-outline-nav button');
  await page.waitForSelector('.docx-outline-nav', { hidden: true });
  assert.ok((await box('.layout-page')).x <= 10);
  const collapsedCaret = await box('[data-testid="caret"]');
  await page.mouse.click(collapsedCaret.x + 2, collapsedCaret.y + 8);
  await page.keyboard.type('X');
  await page.waitForFunction(() => document.querySelector('.layout-page').innerText.startsWith('XWorking notes'));
  await page.setViewport({ width: 1190, height: 660 });
  await checkReopen(page, '.docx-editor__scroll-container', 1310);
  await page.waitForSelector('.docx-outline-nav', { visible: true });
  assert.deepEqual(await headings(), expected, 'after reopening at a saved reading position');

  // An external refresh replaces the editor in the same webview.
  await page.evaluate(buffer => {
    const content = { buffer, fileName: 'notes.docx', readOnly: true };
    window.dispatchEvent(new MessageEvent('message', { data: { type: 'open', content } }));
  }, [...makeDocx('Results')]);
  await page.waitForSelector('.word-readonly-banner', { visible: true });
  await page.waitForSelector('.docx-outline-nav', { visible: true });
  assert.deepEqual(await headings(), ['Introduction', 'Results'], 'after a read-only refresh');
});

async function checkReopen(page, selector, top) {
  await page.waitForFunction((selector, top) => {
    const el = document.querySelector(selector);
    return el && el.scrollHeight - el.clientHeight >= top;
  }, {}, selector, top);
  const actual = await page.$eval(selector, async (el, top) => {
    el.scrollTop = top;
    for (let i = 0; i < 4; i++) await new Promise(requestAnimationFrame);
    return el.scrollTop;
  }, top);
  assert.ok(actual > 0);
  await page.reload();
  await page.waitForFunction((selector, y) => Math.abs(document.querySelector(selector)?.scrollTop - y) < 2, {}, selector, actual);
  const restored = await page.$eval(selector, async el => {
    for (let i = 0; i < 6; i++) await new Promise(requestAnimationFrame);
    return el.scrollTop;
  });
  assert.ok(Math.abs(restored - actual) < 2, `${selector} reopened at ${restored}, expected ${actual}`);
}

test('scrolling without moving the selection is remembered by spreadsheets', options, async t => {
  const csv = Array.from({ length: 600 }, (_, i) => i + ',value').join('\n');
  const page = await openViewer(t, 'excel', { ext: 'csv', documentCacheId: 'file:///work/data.csv', buffer: [...strToU8(csv)] });
  await checkReopen(page, '.x-spreadsheet-scrollbar.vertical', 1650);
});

test('TOML restores the visible code even with the cursor at the beginning', options, async t => {
  const text = Array.from({ length: 300 }, (_, i) => 'key' + i + ' = 1').join('\r\n');
  const page = await openViewer(t, 'toml', { reset: true, version: 1, text });
  await checkReopen(page, '.cm-scroller', 1600);
});

test('an archive reopens inside the last directory and restores the file list position', options, async t => {
  const files = Array.from({ length: 90 }, (_, i) => ({ name: 'file-' + i, entryName: 'docs/file-' + i, size: i }));
  const docs = { name: 'docs', isDirectory: true, entryName: 'docs', children: files };
  const page = await openViewer(t, 'zip', { files: [docs], folderMap: { docs } });
  await page.waitForSelector('.zip-table-row');
  await page.evaluate(() => window.dispatchEvent(new MessageEvent('message', { data: { type: 'openDir', content: 'docs' } })));
  await checkReopen(page, '.zip-content', 510);
  assert.equal(await page.$$eval('.zip-table-row', rows => rows.length), files.length + 1);
});

test('XHTML remembers same-named files separately and clamps the position in shorter files', options, async t => {
  const puppeteer = createRequire(join(office, 'package.json'))('puppeteer-core');
  const browser = await puppeteer.launch({ executablePath: browserPath, headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.setRequestInterception(true);
  page.on('request', req => {
    const url = new URL(req.url());
    if (url.pathname === '/xhtml-position.mjs' || url.pathname === '/view-position.mjs') {
      return req.respond({ contentType: 'application/javascript', body: readFileSync(join(office, 'resource', url.pathname)) });
    }
    if (url.pathname !== '/') return req.abort();
    const directory = url.searchParams.has('other') ? 'other' : 'work';
    const height = url.searchParams.has('short') ? 450 : 2200;
    return req.respond({ contentType: 'text/html', body: `<!doctype html>
      <body data-line-marks-file="file:///${directory}/demo.xhtml">
      <iframe id="preview-document" height="200" sandbox="allow-same-origin"
        srcdoc="<!doctype html><body style='height:${height}px;margin:0'></body>"></iframe>
      <script type="module" src="/xhtml-position.mjs"></script></body>` });
  });
  async function readAt(query, top) {
    await page.goto('http://localhost/' + query);
    return page.evaluate(async top => {
      const doc = document.querySelector('iframe').contentDocument;
      if (top != null) doc.scrollingElement.scrollTop = top;
      for (let i = 0; i < 4; i++) await new Promise(requestAnimationFrame);
      return doc.scrollingElement.scrollTop;
    }, top);
  }
  assert.equal(await readAt('', 1120), 1120);
  assert.equal(await readAt('?other'), 0);
  assert.equal(await readAt(''), 1120);
  assert.equal(await readAt('?short'), 250);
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
