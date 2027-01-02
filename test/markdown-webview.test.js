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

async function openMarkdown(t, content, editMode = 'wysiwyg') {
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
    config: { language: 'en', editMode, editorTheme: 'Auto' },
    content,
  };
  const html = readFileSync(join(base, 'index.html'), 'utf8')
    .replaceAll('{{vditorLang}}', 'en_US').replace('{{baseUrl}}', rootPath)
    .replace('{{initialOpenPayload}}', () => JSON.stringify(payload));
  await page.evaluateOnNewDocument(() => {
    window.acquireVsCodeApi = () => ({
      postMessage({ type, content }) {
        if (type === 'activeLine') window.lastSourceLine = content;
        if (type === 'save') window.lastSavedText = content;
        if (type === 'openLink') (window.openedLinks ??= []).push(content);
      },
      getState() {}, setState() {},
    });
  });
  await page.setRequestInterception(true);
  page.on('request', request => {
    if (request.isNavigationRequest()) return request.respond({ contentType: 'text/html', body: html });
    return request.url().startsWith('file:') ? request.continue() : request.abort();
  });
  await page.goto(rootPath + '/index.html');
  return page;
}

for (const mode of ['wysiwyg', 'ir']) {
  test('colored Markdown preserves inline formulas and bold text when edited and reopened in ' + mode, browserOptions, async t => {
    const title = '**<span style="color:#124578">Example</span>**';
    const colored = '<span style="color:#124578">变量 $x$，序列 $x\'&#95;1,&#92;dots,x\'&#95;{32}$，差值 $&#124;&#92;Delta&#124;$。</span>';
    const content = [title + ' ' + colored, 'Editable'].join('\n\n');
    const page = await openMarkdown(t, content, mode);
    const body = '.vditor-' + mode + ' .vditor-reset';
    const math = body + ' [data-file-editor-color] .language-math';
    const check = async () => {
      await page.waitForSelector(math + ' .katex', { visible: true });
      assert.deepEqual(await page.$$eval(math, nodes => nodes.map(n => n.dataset.math)), [
        'x', "x'_1,\\dots,x'_{32}", '|\\Delta|',
      ]);
      assert.equal(await page.$eval(body + ' strong [data-file-editor-color]', el => el.textContent), 'Example');
    };
    await check();
    await page.$eval(body, el => {
      el.focus();
      getSelection().collapse(el.querySelector('p:last-of-type').firstChild, 0);
    });
    await page.keyboard.type('New ');
    await page.waitForFunction(() => window.lastSavedText?.includes('New Editable'));
    const saved = await page.evaluate(() => window.lastSavedText);
    assert.equal(saved.trim(), content.replace('Editable', 'New Editable')
      .replaceAll('&#95;', '_').replaceAll('&#92;', '\\').replaceAll('&#124;', '|'));
    await page.evaluate(content => window.postMessage({ type: 'update', content: content + '\nReloaded' }, '*'), saved);
    await page.waitForFunction(selector => document.querySelector(selector).textContent.includes('Reloaded'), {}, body);
    await check();
    // Replacing the paragraph during input must render the formulas on either side of the caret.
    await page.$eval(body, editor => {
      const span = editor.querySelector('.language-math').closest('[data-file-editor-color]');
      const prose = [...span.childNodes].find(node => node.nodeType === Node.TEXT_NODE && node.data.includes('序列'));
      editor.focus();
      getSelection().collapse(prose, prose.data.indexOf('序列'));
    });
    await page.keyboard.type('A');
    await page.waitForFunction(() => window.lastSavedText?.includes('Reloaded') && window.lastSavedText.includes('A'));
    await check();
  });
}

for (const mode of ['wysiwyg', 'ir']) {
  test('Markdown simplifies legacy black text on save and retains formatting in ' + mode, browserOptions, async t => {
    const black = text => '<span style="color:#000000">' + text + '</span>';
    const caption = '**' + black('Fig. 1 &#124; Overview.') + '** **' + black('a.') + '**' +
      black(' After ') + '*' + black('T') + '*' + black(' steps.') + black(' End.');
    const plain = '**Fig. 1 | Overview.** **a.** After *T* steps. End.';
    const mixed = '<span style="color:#ff0000">A</span><span style="color:#ff0000">B</span>' + black('C') +
      '<span style="color:black;background-color:#ffeeaa">D</span><span style="background-color:#ffeeaa">E</span>';
    const literal = '\x60' + black('Example') + '\x60';
    const page = await openMarkdown(t, [
      caption, caption.replace(/[*<&]/g, '\\$&'),
      black('变量 $m&#95;d$ 和 $&#124;&#92;Delta&#124;$，&#91;docs&#93;(https://example.org/a&#95;b)。'),
      mixed, literal, '| A | B |\n| --- | --- |\n| ' + black('x&#124;y') + ' | 1 |', 'Editable',
    ].join('\n\n'), mode);
    const body = '.vditor-' + mode + ' .vditor-reset';
    await page.waitForSelector(body + ' .katex', { visible: true });
    assert.equal(await page.evaluate(() => window.lastSavedText), undefined);
    assert.equal((await page.$$(body + ' strong')).length, 4);
    assert.equal((await page.$$(body + ' em')).length, 2);
    await page.$eval(body, el => {
      el.focus();
      getSelection().collapse(el.querySelector('p:last-of-type').firstChild, 0);
    });
    await page.keyboard.type('New ');
    await page.waitForFunction(() => window.lastSavedText?.includes('New Editable'));
    const saved = await page.evaluate(() => window.lastSavedText.trim());
    const blocks = saved.split('\n\n');
    assert.deepEqual(blocks.slice(0, 5), [
      plain, plain, '变量 $m_d$ 和 $|\\Delta|$，[docs](https://example.org/a_b)。',
      '<span style="color:#ff0000">AB</span>C<span style="background-color:#ffeeaa">DE</span>', literal,
    ]);
    assert.match(blocks[5], /x&#124;y/);
    await page.evaluate(text => window.postMessage({ type: 'update', content: text + '\n\nReloaded' }, '*'), saved);
    await page.waitForFunction(selector => document.querySelector(selector).textContent.includes('Reloaded'), {}, body);
    assert.equal((await page.$$(body + ' strong')).length, 4);
    assert.equal((await page.$$(body + ' em')).length, 2);
    assert.equal((await page.$$(body + ' .language-math')).length, 2);
    assert.equal((await page.$$(body + ' td')).length, 2);
    assert.equal((await page.$$(body + ' [data-file-editor-color]')).length, 2);
  });
}

for (const mode of ['wysiwyg', 'ir']) {
  test('Markdown default paste renders inline TeX immediately and saves its source in ' + mode, browserOptions, async t => {
    const source = '集合 $\\mathcal{I}$，参数 $\\tau_i$ 和 $\\delta_i$，比较 $x<y$。';
    const page = await openMarkdown(t, 'Tail', mode);
    const body = '.vditor-' + mode + ' .vditor-reset';
    await page.waitForSelector(body + ' p', { visible: true });
    await page.$eval(body, (el, text, rich) => {
      el.focus();
      getSelection().collapse(el.querySelector('p').firstChild, 0);
      const clipboardData = new DataTransfer();
      clipboardData.setData('text/plain', text);
      if (rich) {
        clipboardData.setData('text/html', '<div style="font-family:monospace">Preview</div>');
        clipboardData.setData('vscode-editor-data', JSON.stringify({ mode: 'plaintext' }));
      }
      el.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
    }, source, mode === 'ir');
    const check = async () => {
      await page.waitForFunction(s => document.querySelectorAll(s + ' .katex').length === 4, {}, body);
      assert.deepEqual(await page.$$eval(body + ' .language-math', nodes => nodes.map(n => n.dataset.math)),
        ['\\mathcal{I}', '\\tau_i', '\\delta_i', 'x<y']);
    };
    await check();
    await page.waitForFunction(() => window.lastSavedText);
    const saved = await page.evaluate(() => window.lastSavedText.trim());
    assert.equal(saved, source + 'Tail');
    await page.evaluate(text => window.postMessage({ type: 'update', content: text + '\n\nReloaded' }, '*'), saved);
    await page.waitForFunction(s => document.querySelector(s).textContent.includes('Reloaded'), {}, body);
    await check();
  });
}

test('Markdown paste respects literal dollars and explicit plain text', browserOptions, async t => {
  const page = await openMarkdown(t, 'Tail');
  const body = '.vditor-wysiwyg .vditor-reset';
  await page.waitForSelector(body + ' p', { visible: true });
  await page.$eval(body, el => {
    el.focus();
    getSelection().collapse(el.querySelector('p').firstChild, 0);
    const paste = text => {
      const clipboardData = new DataTransfer();
      clipboardData.setData('text/plain', text);
      el.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
    };
    paste('**Cost** $5 and $10, \\$x\\$. ');
    localStorage.setItem('vditor-global-settings', JSON.stringify({ pasteFormat: 'plainText' }));
    paste('Literal $\\tau_i$. ');
  });
  await page.waitForFunction(() => window.lastSavedText?.includes('Literal'));
  assert.equal(await page.$(body + ' .language-math, ' + body + ' strong'), null);
  assert.match(await page.$eval(body, el => el.innerText), /Literal \$\\tau_i\$/);
});

for (const mode of ['wysiwyg', 'ir']) {
  test('Markdown drops black across blocks, keeping raw colored math and code in ' + mode, browserOptions, async t => {
    const span = (color, text) => '<span style="color:' + color + '">' + text + '</span>';
    const line = '其中，$\\mathcal{I}$ 是集合，$\\tau_i$ 是容差。';
    const red = span('red', '$\\alpha$ 和 $x\'_{1}$，&#42; &#95; &#91;');
    const code = span('#ff0000', '\x60a_b | x < b & c * [d]\x60');
    const block = span('red', '$$\n\\alpha_i & \\beta_j\n$$');
    const fenced = span('red', '\x60\x60\x60txt\n\\code_a | [*]\n\x60\x60\x60');
    const escaped = span('red', '&#92;$cost&#95;1 and $\\tau_i$');
    const content = [
      '# ' + span('BLACK', 'Heading'),
      '**' + span(' #000 ', 'Bold') + '** *' + span(' #000000FF ', 'Italic') + '*',
      span('RGBA( 0, 0, 0, 1 )', line), line, red, code, block, fenced, escaped,
      '| A | B |\n| --- | --- |\n| ' + span('rgb(0,0,0)', '$a_b$ &#124; b') + ' | ' + span('red', '$a_b$') + ' |',
      'Tail',
    ].join('\n\n');
    const page = await openMarkdown(t, content, mode);
    const body = '.vditor-' + mode + ' .vditor-reset';
    await page.waitForSelector(body + ' td .katex');
    await page.$eval(body, el => {
      el.focus();
      getSelection().collapse(el.querySelector('p:last-of-type').firstChild, 0);
    });
    await page.keyboard.type('New ');
    await page.waitForFunction(() => window.lastSavedText?.includes('New Tail'));
    const saved = await page.evaluate(() => window.lastSavedText.trim());
    const blocks = saved.split(/\n{2,}/);
    assert.deepEqual(blocks.slice(0, 9), [
      '# Heading', '**Bold** *Italic*', line, line, red, code, block, fenced, escaped,
    ]);
    assert.match(blocks[9], /\| \$a_b\$ &#124; b +\| <span style="color:red">\$a_b\$<\/span> *\|/);
    await page.evaluate(text => window.postMessage({ type: 'update', content: text + '\n\nReloaded' }, '*'), saved);
    await page.waitForFunction(s => document.querySelector(s).textContent.includes('Reloaded'), {}, body);
    assert.equal((await page.$$(body + ' td')).length, 2);
    assert.deepEqual(await page.$$eval(body + ' td .language-math', nodes => nodes.map(n => n.dataset.math)), ['a_b', 'a_b']);
  });

  test('red editing leaves typed math uncolored and resumes after it in ' + mode, browserOptions, async t => {
    const page = await openMarkdown(t, 'Start', mode);
    const body = '.vditor-' + mode + ' .vditor-reset';
    await page.waitForSelector(body + ' p', { visible: true });
    await page.click('[data-type="red-editing"]');
    await page.$eval(body, el => {
      el.focus();
      const node = el.querySelector('p').firstChild;
      getSelection().collapse(node, node.length);
    });
    await page.keyboard.type('A $\\tau_i$ B');
    await page.waitForSelector(body + ' .katex');
    await page.waitForFunction(() => window.lastSavedText?.includes('B</span>'));
    assert.equal(await page.$(body + ' [data-file-editor-color] .language-math'), null);
    assert.match(await page.evaluate(() => window.lastSavedText),
      /<span style="color:#ff0000">A *<\/span> *\$\\tau_i\$ *<span style="color:#ff0000"> *B<\/span>/);
  });
}

test('Markdown default paste reads escaped black spans as Markdown', browserOptions, async t => {
  const page = await openMarkdown(t, 'Original');
  const body = '.vditor-wysiwyg .vditor-reset';
  await page.waitForSelector(body + ' p', { visible: true });
  await page.$eval(body, el => {
    el.focus();
    getSelection().collapse(el.querySelector('p').firstChild, 0);
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/plain', '\\*\\*\\<span style="color:#000000">A \\&#124; B\\</span>\\*\\*');
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
  });
  await page.waitForSelector(body + ' strong', { visible: true });
  await page.waitForFunction(() => window.lastSavedText?.includes('**A | B**'));
  assert.doesNotMatch(await page.evaluate(() => window.lastSavedText), /span|&#124;/);
});

test('editing only a colored Markdown formula saves its TeX and refreshes the preview on exit', browserOptions, async t => {
  const colored = '<span style="color:#ff0000;background-color:#ffeeaa">变量 $m&#95;d$。</span>';
  const content = [colored, 'Next'].join('\n\n');
  const page = await openMarkdown(t, content);
  const math = '.vditor-wysiwyg [data-file-editor-color] .language-math';
  await page.waitForSelector(math + ' .katex');
  await page.click(math + ' .katex');
  await page.waitForSelector('.vditor-math-inline .cm-content', { visible: true });
  await page.keyboard.press('End');
  await page.keyboard.type('+1');
  await page.keyboard.press('Escape');
  await page.waitForFunction(selector => document.querySelector(selector)?.dataset.math === 'm_d+1', {}, math);
  await page.waitForFunction(() => window.lastSavedText?.includes('+1'));
  assert.equal((await page.evaluate(() => window.lastSavedText)).trim(), content.replace('m&#95;d', 'm_d+1'));
});

test('colored Markdown renders math and emphasis without changing prices or code examples', browserOptions, async t => {
  const literal = '<span style="color:#000000">$x$</span>';
  const page = await openMarkdown(t, [
    '<span style="color:#000000">&#42;&#42;Vector&#42;&#42; $&#92;mathbf{m}&#92;in&#91;0,1&#93;^{512}$，$&#92;odot$</span>',
    '<span style="color:#ff0000">Prices $5 and $10</span>',
    '`' + literal + '`',
    '$$\n\\pi=x\n$$',
  ].join('\n\n'));
  const body = '.vditor-wysiwyg .vditor-reset';
  await page.waitForFunction(selector => document.querySelectorAll(selector + ' .katex').length === 3, {}, body);
  assert.equal(await page.$eval(body + ' strong', el => el.textContent), 'Vector');
  assert.deepEqual(await page.$$eval(body + ' p .language-math', nodes => nodes.map(n => n.dataset.math)), [
    '\\mathbf{m}\\in[0,1]^{512}', '\\odot',
  ]);
  assert.ok(await page.$eval(body, el => el.innerText.includes('Prices $5 and $10')));
  assert.equal(await page.$eval(body + ' p code:not([data-type])', el => el.textContent.replaceAll('\u200b', '')), literal);
});

for (const mode of ['wysiwyg', 'ir']) {
  test('Markdown renders escaped variables in bold and plain prose without rewriting the source in ' + mode, browserOptions, async t => {
    const source = '**变量 \\*s\\*。** 后文 \\*s\\* = 0.5，\\*s\\* = 1.5。\n\n' +
      '<span style="color:#124578">变量 &#92;&#42;x&#92;&#42;。</span>';
    const page = await openMarkdown(t, source, mode);
    const body = '.vditor-' + mode + ' .vditor-reset';
    const check = async () => {
      await page.waitForSelector(body + ' strong em', { visible: true });
      assert.deepEqual(await page.$$eval(body + ' p em', nodes => nodes.map(el => [
        el.textContent, getComputedStyle(el).fontStyle, !!el.closest('strong'),
      ])), [['s', 'italic', true], ['s', 'italic', false], ['s', 'italic', false], ['x', 'italic', false]]);
      assert.equal(await page.$(body + ' p [data-type="backslash"]'), null);
    };
    await check();
    await page.$eval(body, el => {
      el.focus();
      getSelection().collapse(el.querySelector('strong').firstChild, 0);
    });
    await page.keyboard.type('A');
    await page.waitForFunction(() => window.lastSavedText?.includes('A'));
    const saved = await page.evaluate(() => window.lastSavedText.trim());
    assert.equal(saved, source.replace('**', '**A'));
    await check();
    await page.evaluate(text => window.postMessage({ type: 'update', content: text + '\n\nReloaded' }, '*'), saved);
    await page.waitForFunction(selector => document.querySelector(selector).textContent.includes('Reloaded'), {}, body);
    await check();
  });
}

test('Markdown keeps escaped stars literal in examples, products, paths and code', browserOptions, async t => {
  const source = 'a\\*b\\*c, 2\\*3\\*4, \\*word\\*, \\*\\*x\\*\\*, C:\\*s\\*.txt, ' +
    '`\\*s\\*` and $\\*s\\*$\n\n~~~text\n\\*s\\*\n~~~\n\n*normal*';
  const page = await openMarkdown(t, source);
  const body = '.vditor-wysiwyg .vditor-reset';
  await page.waitForSelector(body + ' em');
  assert.deepEqual(await page.$$eval(body + ' em', nodes => nodes.map(el => el.textContent)), ['normal']);
  assert.match(await page.$eval(body + ' p', el => el.innerText), /a\*b\*c, 2\*3\*4, \*word\*, \*\*x\*\*, C:\*s\*\.txt/);
});

test('Markdown default paste renders escaped variables and keeps the enclosing bold sentence', browserOptions, async t => {
  const page = await openMarkdown(t, 'Original');
  const body = '.vditor-wysiwyg .vditor-reset';
  await page.waitForSelector(body + ' p', { visible: true });
  await page.$eval(body, el => {
    el.focus();
    getSelection().collapse(el.querySelector('p').firstChild, 0);
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/plain', '**Test \\*s\\*.** Next \\*s\\* = 0.5.');
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
  });
  await page.waitForSelector(body + ' strong em', { visible: true });
  assert.deepEqual(await page.$$eval(body + ' p em', nodes => nodes.map(el => el.textContent)), ['s', 's']);
});

for (const mode of ['wysiwyg', 'ir']) {
  test('Markdown links open on Ctrl+click and round-trip inside colored text in ' + mode, browserOptions, async t => {
    const first = 'https://example.com/group/a_b';
    const second = 'https://example.org/read?q=1&n=2#section';
    const colored = '<span style="color:#124578">资料 &#91;REF: A&#93;（&#91;https://example.com/group/a&#95;b&#93;(https://example.com/group/a&#95;b)）、&#91;说明&#93;(https://example.org/info)。</span>';
    const source = [colored, '另见（' + second + '）。', '[Native](https://example.com/native)',
      '\\[' + first + '\\](' + first + ')', 'Editable'].join('\n\n');
    const page = await openMarkdown(t, source, mode);
    const body = '.vditor-' + mode + ' .vditor-reset';
    const selector = body + ' p a[href], ' + body + ' p .vditor-ir__link';
    await page.waitForSelector(body + ' [data-file-editor-color] a', { visible: true });
    const expected = [first, 'https://example.org/info', second, 'https://example.com/native', first];
    assert.equal(await page.$eval(body + ' [data-file-editor-color]', el => el.innerText), '资料 [REF: A]（' + first + '）、说明。');
    const links = await page.$$(selector);
    assert.equal(links.length, expected.length);
    await page.keyboard.down('Control');
    for (const link of links) {
      assert.ok(await link.evaluate(el => {
        const style = getComputedStyle(el);
        return style.cursor === 'pointer' && style.textDecorationLine.includes('underline') &&
          style.color !== getComputedStyle(el.closest('p')).color;
      }));
      await link.click();
    }
    await page.keyboard.up('Control');
    assert.equal(await page.$('.vditor-link-popover__href'), null);
    assert.deepEqual(await page.evaluate(() => window.openedLinks), expected);
    await page.$eval(body, el => {
      el.focus();
      getSelection().collapse(el.querySelector('p:last-of-type').firstChild, 0);
    });
    await page.keyboard.type('New ');
    await page.waitForFunction(() => window.lastSavedText?.includes('New Editable'));
    const saved = await page.evaluate(() => window.lastSavedText.trim());
    assert.equal(saved, source.replace('Editable', 'New Editable'));
    await page.evaluate(text => window.postMessage({ type: 'update', content: text + '\n\nReloaded' }, '*'), saved);
    await page.waitForFunction(selector => document.querySelector(selector).textContent.includes('Reloaded'), {}, body);
    assert.equal((await page.$$(selector)).length, expected.length);
    await page.$eval(body, el => {
      el.focus();
      getSelection().collapse(el.querySelectorAll('[data-file-editor-color] a')[1].firstChild, 1);
    });
    await page.keyboard.type('AB');
    await page.waitForFunction(() => window.lastSavedText?.includes('说AB明'));
    assert.ok(await page.evaluate(() => window.lastSavedText.includes('&#91;说AB明&#93;(https://example.org/info)')));
    assert.equal((await page.$$(selector)).length, expected.length);
  });
}

for (const mode of ['wysiwyg', 'ir']) {
  test('Markdown single-click edits native, colored and bare links without opening them in ' + mode, browserOptions, async t => {
    const colored = '<span style="color:#124578">&#91;Docs&#93;(https://example.org/old)</span>';
    const content = ['[Native](https://example.org/native)', colored, 'See https://example.org/bare', 'Tail'].join('\n\n');
    const page = await openMarkdown(t, content, mode);
    const body = '.vditor-' + mode + ' .vditor-reset';
    const selector = body + ' p a[href], ' + body + ' p .vditor-ir__link';
    await page.waitForSelector(selector);
    const links = await page.$$(selector);
    const field = '.vditor-link-popover__href';
    await links[0].click();
    await page.waitForSelector(mode === 'ir' ? body + ' .vditor-ir__marker--link' : field, { visible: true });
    assert.equal(await page.evaluate(() => window.lastSavedText), undefined);
    for (const [i, target] of [[1, 'updated'], [2, 'new']]) {
      await page.click(body + ' p:last-of-type');
      await links[i].click();
      await page.waitForSelector(field, { visible: true });
      await page.$eval(field, el => { el.focus(); el.select(); });
      await page.keyboard.type('https://example.org/' + target);
      await page.waitForFunction(s => window.lastSavedText?.includes('https://example.org/' + s), {}, target);
      await page.keyboard.press('Escape');
    }
    assert.deepEqual(await page.evaluate(() => window.openedLinks ?? []), []);
    assert.equal(await page.evaluate(() => window.lastSavedText.trim()), content.replace('/old', '/updated').replace('/bare', '/new'));
    await links[2].click();
    const label = '.vditor-link-popover__text';
    await page.waitForSelector(label, { visible: true });
    await page.$eval(label, el => { el.focus(); el.select(); });
    await page.keyboard.type('New label');
    await page.waitForFunction(() => window.lastSavedText?.includes('[New label](https://example.org/new)'));
    await page.keyboard.press('Escape');
    await page.keyboard.down('Control');
    await links[1].click();
    await links[2].click();
    await page.keyboard.up('Control');
    assert.deepEqual(await page.evaluate(() => window.openedLinks), ['https://example.org/updated', 'https://example.org/new']);
  });
}

test('Markdown default paste recognizes web links without capturing surrounding punctuation', browserOptions, async t => {
  const page = await openMarkdown(t, 'Original');
  const body = '.vditor-wysiwyg .vditor-reset';
  await page.waitForSelector(body + ' p', { visible: true });
  await page.$eval(body, el => {
    el.focus();
    getSelection().collapse(el.querySelector('p').firstChild, 0);
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/plain', '参见（[A](https://example.org/a_b)）、https://example.org/b(c)。');
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
  });
  await page.waitForSelector(body + ' a', { visible: true });
  assert.deepEqual(await page.$$eval(body + ' a', links => links.map(a => a.href)),
    ['https://example.org/a_b', 'https://example.org/b(c)']);
});

test('Markdown links preserve code samples and do not navigate while selecting text', browserOptions, async t => {
  const page = await openMarkdown(t, [
    '[Select this label](https://example.org/start)',
    '`https://example.org/code`', '~~~text\nhttps://example.org/fence\n~~~',
    '<span style="color:#000000">&#91;bad&#93;(javascript:alert(1))</span>',
  ].join('\n\n'));
  const selector = '.vditor-wysiwyg .vditor-reset a[href]';
  await page.waitForSelector(selector);
  assert.equal((await page.$$(selector)).length, 1);
  await page.$eval(selector, a => {
    const text = a.firstChild;
    getSelection().setBaseAndExtent(text, 0, text, 6);
    a.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
    getSelection().collapse(text, 0);
    a.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 2 }));
    a.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true, detail: 2 }));
  });
  assert.deepEqual(await page.evaluate(() => window.openedLinks ?? []), []);
});

test('Markdown ignores legacy typewriter mode and preserves other typography settings', browserOptions, async t => {
  const page = await openMarkdown(t, 'First paragraph.\n\nSecond paragraph.');
  await page.waitForSelector('.vditor-wysiwyg .vditor-reset p');
  await page.evaluate(() => localStorage.setItem('vditor-global-settings', JSON.stringify({
    typewriterMode: true, editorLineHeight: 1.9, pasteFormat: 'plainText',
  })));
  await page.reload();
  await page.waitForSelector('.vditor-wysiwyg .vditor-reset p', { visible: true });
  await page.click('.vditor-toolbar [data-type="settings"]');
  await page.waitForSelector('[data-lh-value]', { visible: true });

  assert.equal(await page.$('.vditor--typewriter, [data-toggle-key="typewriterMode"]'), null);
  assert.equal(await page.$eval('[data-lh-value]', input => input.value), '1.9');
  assert.ok(await page.$('[data-lh-key] + div [data-dropdown-key="pasteFormat"]'));
  await page.click('[data-lh-step="0.1"]');
  const settings = await page.evaluate(() => JSON.parse(localStorage.getItem('vditor-global-settings')));
  assert.equal(settings.typewriterMode, undefined);
  assert.equal(settings.editorLineHeight, 2);
  assert.equal(settings.pasteFormat, 'plainText');
});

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

async function markedLines(page, ...numbers) {
  // Give the layout observer a chance to replace the old highlight layer.
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  await page.waitForFunction(expected => {
    const dots = document.querySelectorAll('.vditor-line-numbers__item > .file-line-mark-dot');
    return document.querySelectorAll('.markdown-line-mark').length === expected.length &&
      [...dots].map(dot => dot.parentElement.textContent).join(',') === expected.join(',');
  }, {}, numbers);
}

for (const mode of ['wysiwyg', 'ir']) {
  test('Markdown ' + mode + ' F9 stays on the edited occurrence of repeated text', browserOptions, async t => {
    const page = await openMarkdown(t, '前段\n\n重复\n\n重复\n\n最后', mode);
    const root = '.vditor-' + mode + ' .vditor-reset';
    const target = root + ' p:nth-of-type(2)';
    await page.waitForSelector(target, { visible: true });
    const select = whole => page.$eval(target, (p, whole) => {
      p.closest('.vditor-reset').focus();
      if (whole) getSelection().setBaseAndExtent(p.firstChild, 0, p.lastChild, p.lastChild.length);
      else getSelection().collapse(p.firstChild, 1);
    }, whole);
    await select(false);
    await page.keyboard.press('F9');
    await markedLines(page, 3);
    await page.keyboard.type('abc');
    await markedLines(page, 3);
    await page.keyboard.press('Backspace');
    await markedLines(page, 3);
    await select(true);
    await page.keyboard.sendCharacter('整行替换');
    await markedLines(page, 3);
    await select(true);
    await page.keyboard.press('Backspace');
    await page.waitForFunction(() => document.querySelectorAll('.markdown-line-mark').length === 1);
    await page.keyboard.sendCharacter('最终内容');
    await page.waitForFunction(() => window.lastSavedText?.includes('最终内容'));
    await markedLines(page, 3);
    const saved = await page.evaluate(() => window.lastSavedText);
    assert.equal(saved.trim(), '前段\n\n最终内容\n\n重复\n\n最后');
    await page.reload();
    await page.waitForSelector(target, { visible: true });
    await page.evaluate(content => window.postMessage({ type: 'update', content }, '*'), saved);
    await page.waitForFunction(s => document.querySelector(s)?.textContent === '最终内容', {}, target);
    await markedLines(page, 3);
    await select(false);
    await page.keyboard.press('F9');
    await markedLines(page);
    assert.equal(await page.evaluate(() => localStorage.getItem('markdown-webview-test-line-marks')), null);
  });

  test('Markdown ' + mode + ' keeps separate marks when splitting and rejoining paragraphs', browserOptions, async t => {
    const page = await openMarkdown(t, 'one\nsecond\nthird', mode);
    const root = '.vditor-' + mode + ' .vditor-reset';
    await page.waitForSelector(root + ' p', { visible: true });
    await page.$eval(root, editor => {
      editor.focus();
      getSelection().selectAllChildren(editor.querySelector('p'));
    });
    await page.click('[data-line-mark-button]');
    await markedLines(page, 1, 2, 3);
    await page.$eval(root + ' p', p => getSelection().collapse(p.firstChild, 3));
    await page.keyboard.press('Enter');
    await page.keyboard.type('x');
    await markedLines(page, 1, 4, 5);
    await page.keyboard.press('Home');
    await page.keyboard.press('Backspace');
    // The editor can keep "second" in a separate paragraph after joining.
    // Check the actual saved source rather than assuming a blank-line policy.
    await page.waitForFunction(() => window.lastSavedText?.startsWith('onex'));
    const lines = (await page.evaluate(() => window.lastSavedText)).split('\n');
    await markedLines(page, 1, lines.indexOf('second') + 1, lines.indexOf('third') + 1);
  });

  test('Markdown ' + mode + ' numbers and status follow physical source lines', browserOptions, async t => {
    const content = [
      '---', 'title: Sample', 'author: Test', '---', '',
      '# Heading', '', 'First', 'Second  ', 'Third', '',
      '1. Main', '   - Nested', '   - More', '2. Final', '',
      '> Quote', '> Continuation', '',
      '| A | B |', '| :--- | ---: |', '| Row | Value |', '',
      '~~~js', 'let a = 1;', '', 'let b = 2;', '~~~', '',
      '## Next', '', '', 'Body', '', '---', '', '$$', 'x=1', '$$', '', 'End', '',
    ].join('\r\n');
    const page = await openMarkdown(t, content, mode);
    await page.setViewport({ width: 1200, height: 1800 });
    const root = '.vditor-' + mode + ' .vditor-reset';
    await page.waitForSelector(root + ' .cm-content .cm-line');
    await page.waitForFunction(() => document.querySelectorAll('.vditor-line-numbers__item').length === 22);
    const numbers = await page.$$eval('.vditor-line-numbers__item', nodes => nodes.map(n => Number(n.textContent)));
    assert.deepEqual(numbers, [1, 6, 8, 9, 10, 12, 13, 14, 15, 17, 18, 20, 22, 25, 26, 27, 30, 32, 33, 35, 37, 41]);
    for (const [selector, expected] of [['td', 22], ['h2', 30], ['.cm-line', 25]]) {
      await page.click(root + ' ' + selector);
      await waitForSourceLine(page, expected);
    }
    await page.click(root + ' h1');
    await waitForSourceLine(page, 6);
    assert.equal(await page.evaluate(() => window.lastSavedText), undefined, 'moving the caret must not rewrite Markdown');
    await page.evaluate(() => window.postMessage({ type: 'update', content: 'Title\n===\n\nNew\n\nLast' }, '*'));
    await page.waitForFunction(() => document.querySelector('.vditor-line-numbers__item:last-child')?.textContent === '6');
    await page.click(root + ' > p:last-of-type');
    await waitForSourceLine(page, 6);
  });
}

async function waitForSourceLine(page, expected) {
  await page.waitForFunction(line =>
    window.lastSourceLine === line &&
    Number(document.querySelector('.vditor-line-numbers__item--active')?.textContent) === line,
  {}, expected);
}

test('Markdown source numbers survive wrapping, hidden numbers and local edits', browserOptions, async t => {
  const content = '# Title\n\n' + 'Long wrapped text '.repeat(34) + '\nNext\n\nFinal';
  const page = await openMarkdown(t, content);
  const root = '.vditor-wysiwyg .vditor-reset';
  await page.waitForSelector(root + ' p');
  await page.$eval(root, editor => {
    editor.focus();
    const node = editor.querySelector('p').firstChild;
    getSelection().collapse(node, node.data.indexOf('\n') - 1);
  });
  await waitForSourceLine(page, 3);
  await page.click('[data-type="line-numbers"]');
  await page.click(root + ' > p:last-of-type');
  await page.waitForFunction(() => window.lastSourceLine === 6);
  await page.click('[data-type="line-numbers"]');
  await waitForSourceLine(page, 6);
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Added');
  await page.waitForFunction(() => window.lastSavedText?.includes('Added'));
  const line = await page.evaluate(() => window.lastSavedText.split('\n').findIndex(text => text.includes('Added')) + 1);
  await waitForSourceLine(page, line);
});

test('Markdown updates source numbers after editing a code block and returning to prose', browserOptions, async t => {
  const page = await openMarkdown(t, 'First\n\n~~~text\ninitial\n~~~\n\nLast');
  await page.waitForSelector('.cm-line', { visible: true });
  await page.click('.cm-line');
  await waitForSourceLine(page, 4);
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await page.keyboard.type('second');
  await page.click('.vditor-wysiwyg .vditor-reset > p:last-of-type');
  await page.waitForFunction(() => window.lastSavedText?.includes('second'));
  await waitForSourceLine(page, 8);
});
