const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createRequire } = require('node:module');
const { zipSync, strToU8 } = require('fflate');
const { createRenderer, withFirstFrame } = require('../src/preview');
const office = createRequire(require.resolve('../integrations/office-viewer/package.json'));

function renderFor(t) {
  const renderer = createRenderer();
  t.after(() => renderer.dispose());
  return (ext, body) => renderer.render(typeof body === 'string' ? { ext, text: body } : { ext, bytes: body }, () => true);
}

test('background text previews are inert, preserve raw source for the editor and escape templates', async t => {
  const render = renderFor(t);
  const text = '<body><h1 onclick="bad()">A &amp; B</h1><script>bad()</script><p>$&amp;</p><img src="https://example.org/p"></body>';
  const frame = await render('html', text);
  assert.equal(frame.snapshot.bodySource, text.slice(6, -7));
  assert.equal(frame.html, '<h1>A &amp; B</h1><p>$&amp;</p>');
  const page = '<html><head></head><body class="editor"><main></main></body></html>';
  const output = withFirstFrame(page, frame);
  assert.ok(output.includes('inert aria-hidden="true">' + frame.html + '</div><main>'));
  assert.equal(withFirstFrame(page, undefined), page);
  const md = await render('md', '# **标题**\n\n[Link](https://example.org) <img src=x>');
  assert.match(md.html, /<h1><strong>标题<\/strong>/);
  assert.doesNotMatch(md.html, /https:|<img/);
  assert.match((await render('toml', 's = "<test>"')).html, /&lt;test&gt;/);
});

test('background renders PDFs and image data, handles pooled slices and recovers after a corrupt file', async t => {
  const render = renderFor(t);
  const { PDFDocument } = office('pdf-lib');
  assert.equal(await render('pdf', Uint8Array.of(55, 22)), undefined);
  const pdf = await PDFDocument.create();
  pdf.addPage([100, 50]).drawText('sample', { x: 1, y: 12 });
  const { PNG } = office('pngjs');
  const frame = await render('pdf', await pdf.save());
  const png = PNG.sync.read(Buffer.from(frame.src.split(',')[1], 'base64'));
  assert.equal(png.width, 2 * png.height);
  assert.ok(png.data.some(n => n === 0), 'page text was rendered');
  const data = Buffer.from([0, 10, 20, 30, 40, 0]);
  const original = await render('png', data.subarray(1, 5));
  assert.equal(original.src, 'data:image/png;base64,ChQeKA==');
  assert.equal(original.original, true);
  const pixels = new Uint8ClampedArray([120, 90, 0, 255]);
  const psd = office('ag-psd').writePsd({ width: 1, height: 1, imageData: { width: 1, height: 1, data: pixels } });
  assert.match((await render('psd', new Uint8Array(psd))).src, /^data:image\/png;base64,/);
  const tiff = office('utif').encodeImage(pixels.buffer, 1, 1);
  assert.match((await render('tiff', new Uint8Array(tiff))).src, /^data:image\/png;base64,/);
});

test('office, columnar data and archive previews contain actual rows, paragraphs and entry names', async t => {
  const render = renderFor(t);
  const packed = (name, body) => zipSync({ [name]: strToU8(body) });
  const zip = await render('zip', packed('<sample>.txt', 'not extracted'));
  assert.equal(zip.html, '<ul><li>&lt;sample&gt;.txt</li></ul>');
  const docx = await render('docx', packed('word/document.xml', '<w:p><w:r><w:t>Hello &amp; welcome</w:t></w:r></w:p>'));
  assert.match(docx.html, /Hello &amp; welcome/);
  const xmind = await render('xmind', packed('content.json', '[{"rootTopic":{"title":"Notes"}}]'));
  assert.match(xmind.html, /Notes/);
  const xlsx = office('xlsx');
  const book = xlsx.utils.book_new();
  xlsx.utils.book_append_sheet(book, xlsx.utils.aoa_to_sheet([['sample'], ['<123>']]), 'Sheet1');
  const sheet = await render('xlsx', xlsx.write(book, { type: 'buffer', bookType: 'xlsx' }));
  assert.match(sheet.html, /<td>&lt;123&gt;<\/td>/);
  const { parquetWriteBuffer } = office('hyparquet-writer');
  const file = parquetWriteBuffer({ columnData: [{ name: 'score', data: [101, 202], type: 'INT32' }] });
  const parquet = await render('parquet', new Uint8Array(file));
  assert.match(parquet.html, /<td>score<\/td>.*<td>202<\/td>/);
});
