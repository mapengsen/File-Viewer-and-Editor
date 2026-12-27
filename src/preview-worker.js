// Runs only in a short-lived worker. Never execute document scripts, follow
// external references or extract archives into the workspace during restoration.
const { parentPort } = require('node:worker_threads');
const { join } = require('node:path');
const { readFileSync } = require('node:fs');
const MiB = 1024 * 1024;
const asset = file => join(__dirname, '../integrations/office-viewer/out', file);
const esc = value => String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;')
  .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const cell = value => esc(String(value ?? '').slice(0, 200));
const table = rows => '<table>' + rows.slice(0, 36).map(row =>
  '<tr>' + row.slice(0, 18).map(value => '<td>' + cell(value) + '</td>').join('') + '</tr>').join('') + '</table>';
const listing = names => '<ul>' + names.slice(0, 60).map(n => '<li>' + cell(n) + '</li>').join('') + '</ul>';
const dataUrl = (mime, data) => 'data:' + mime + ';base64,' + Buffer.from(data.buffer, data.byteOffset, data.byteLength).toString('base64');
const image = url => '<img alt="" src="' + url + '">';
const tags = new Set('p br hr h1 h2 h3 h4 h5 h6 ul ol li blockquote pre code b strong i em s del u small sup sub mark div table thead tbody tr td th'.split(' '));
const omit = new Set(['script', 'style', 'head', 'noscript', 'template', 'iframe', 'svg', 'object']);

// Only transfer inert, escaped text and structural tags. The real editors
// handle links, styles, embedded resources and other interactive content.
function markup(html) {
  const tree = require('parse5').parseFragment(html);
  let remaining = 18000;
  function render(node, depth) {
    if (remaining <= 0 || depth > 55 || omit.has(node.tagName)) return '';
    if (node.nodeName === '#text') {
      const value = node.value.slice(0, remaining);
      remaining -= value.length;
      return esc(value);
    }
    if (node.tagName === 'img') return esc(node.attrs?.find(a => a.name === 'alt')?.value);
    const tag = node.tagName;
    remaining--;
    let text = '';
    for (const child of node.childNodes ?? []) {
      if (remaining <= 0) break;
      text += render(child, depth + 1);
    }
    if (!tags.has(tag)) return text;
    return '<' + tag + '>' + text + (tag === 'br' || tag === 'hr' ? '' : '</' + tag + '>');
  }
  return render(tree, 0);
}

function renderText(ext, text) {
  if (ext === 'md' || ext === 'markdown') {
    const md = require('markdown-it')({ html: false, breaks: true });
    return { html: markup(md.render(text.slice(0, 48000))) };
  }
  if (ext === 'toml') return { html: '<pre>' + esc(text.slice(0, 14000)) + '</pre>' };
  if (ext === 'xhtml') return { html: markup(text.slice(0, 96000)) };
  // Reuse the editor's source map, including its exact raw tag boundaries.
  if (text.length < 512 * 1024) {
    const snapshot = require('./html').parseSource(text);
    const html = markup(snapshot.bodyHtml.slice(0, 96000));
    const json = JSON.stringify(snapshot);
    if (json.length <= 6 * MiB) return { html, snapshot, cost: json.length * 3 };
    return { html };
  }
  return { html: markup(text.slice(0, 96000)) };
}

const mimes = {
  jpg:'image/jpeg', jpeg:'image/jpeg', pjpeg:'image/jpeg', pjp:'image/jpeg', png:'image/png',
  apng:'image/apng', gif:'image/gif', bmp:'image/bmp', webp:'image/webp', svg:'image/svg+xml',
  cur:'image/x-icon', ico:'image/x-icon',
};
function checkPixels(width, height) {
  if (!(width > 0 && height > 0 && width * height <= 32e6)) throw Error('Preview dimensions exceed budget');
}

// Produce a bounded first image. Original bytes remain untouched for zoom,
// metadata, animation and editing. Small native images can be used as-is.
function raster({width, height, data}) {
  checkPixels(width, height);
  const scale = Math.min(1, 1400 / Math.max(width, height));
  const w = Math.max(1, Math.round(width * scale)), h = Math.max(1, Math.round(height * scale));
  const pixels = Buffer.alloc(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const offset = (Math.floor(y / scale) * width + Math.floor(x / scale)) * 4;
    pixels.writeUInt32LE(data.readUInt32LE(offset), (y * w + x) * 4);
  }
  const png = require('pngjs').PNG.sync.write({ width: w, height: h, data: pixels }, { deflateLevel: 2 });
  return dataUrl('image/png', png);
}
function bitmap(bitmap) {
  const a = bitmap.data;
  return raster({ ...bitmap, data: Buffer.from(a.buffer, a.byteOffset, a.byteLength) });
}
async function renderImage(ext, bytes) {
  if (mimes[ext] && bytes.length <= MiB) return { src: dataUrl(mimes[ext], bytes), original: true };
  if (ext === 'png') {
    checkPixels(bytes.readUInt32BE(16), bytes.readUInt32BE(20));
    return { src: bitmap(require('pngjs').PNG.sync.read(bytes)) };
  }
  if (mimes[ext] === 'image/jpeg') {
    return { src: bitmap(require('jpeg-js').decode(bytes, { maxResolutionInMP: 32, maxMemoryUsageInMB: 200 })) };
  }
  if (ext === 'heic' || ext === 'heif') return { src: bitmap(await require('./heic')({ buffer: bytes })) };
  if (ext === 'tif' || ext === 'tiff') {
    const utif = require('utif');
    const page = utif.decode(bytes.buffer)[0];
    if (!page) return;
    checkPixels(page.t256?.[0], page.t257?.[0]);
    utif.decodeImage(bytes.buffer, page);
    return { src: bitmap({ width: page.width, height: page.height, data: utif.toRGBA8(page) }) };
  }
  if (ext === 'psd') {
    checkPixels(bytes.readUInt32BE(18), bytes.readUInt32BE(14));
    const { initializeCanvas, readPsd } = require('ag-psd');
    initializeCanvas(() => { throw Error('Canvas unavailable'); }, (width, height) => {
      checkPixels(width, height);
      return { width, height, data: new Uint8ClampedArray(width * height * 4) };
    });
    const { imageData } = readPsd(bytes, { skipLayerImageData: true, skipThumbnail: true, useImageData: true });
    if (imageData.data.BYTES_PER_ELEMENT === 2) imageData.data = Uint8ClampedArray.from(imageData.data, n => n / 257);
    if (imageData.data.BYTES_PER_ELEMENT === 4) imageData.data = Uint8ClampedArray.from(imageData.data, n => n * 255);
    return { src: bitmap(imageData) };
  }
  if (ext === 'icns') {
    let best;
    for (let pos=8; pos+8<=bytes.length;) {
      const len = bytes.readUInt32BE(pos+4);
      if (len < 8 || len > bytes.length - pos) break;
      const item = bytes.subarray(pos+8, pos+len);
      if (item.length > 8 && item.readUInt32BE(0) === 0x89504e47 && (!best || item.length > best.length)) best = item;
      pos += len;
    }
    if (best) return { src: dataUrl('image/png', best) };
  }
  if (mimes[ext] && bytes.length <= 6 * MiB) return { src: dataUrl(mimes[ext], bytes), original: true };
}

let pdfium;
async function pdf(bytes) {
  const { PDFiumLibrary } = require('@hyzyla/pdfium');
  pdfium ??= await PDFiumLibrary.init({ wasmBinary: readFileSync(join(__dirname,'pdfium.wasm')) });
  const doc = await pdfium.loadDocument(bytes);
  try {
    const page = doc.getPage(0);
    const { originalWidth, originalHeight } = page.getOriginalSize();
    const scale = Math.min(2, 1320 / Math.max(originalWidth, originalHeight));
    if (!Number.isFinite(scale) || scale <= 0) return;
    const result = await page.render({ scale, colorSpace:'RGBA' });
    return { src: bitmap(result) };
  } finally { doc.destroy(); }
}

async function archive(ext, bytes) {
  if (['zip', 'jar', 'apk', 'vsix'].includes(ext)) {
    // Inspect the central directory only. No file is extracted.
    const names = [];
    require('fflate').unzipSync(bytes, { filter: entry => {
      if (names.length < 60) names.push(entry.name);
      return false;
    } });
    return { html: listing(names) };
  }
  if (ext === 'rar') {
    const { createExtractorFromData } = require('node-unrar-js');
    const extractor = await createExtractorFromData({
      data: bytes.buffer, wasmBinary: readFileSync(asset('unrar.wasm')),
    });
    const names = [];
    for (const header of extractor.getFileList().fileHeaders) {
      if (names.length < 60) names.push(header.name);
    }
    return { html: listing(names) };
  }
  const output = [];
  const module = await require('7z-wasm')({
    wasmBinary: readFileSync(asset('7zz.wasm')),
    stdout: byte => { if (byte != null && output.length < 128 * 1024) output.push(byte); },
    stderr: () => {}, stdin: () => null,
  });
  const list = (data, file) => {
    module.FS.writeFile(file, data);
    module.callMain(['l', '-slt', '-ba', '-p-', file]);
  };
  if (ext === 'gz' || ext === 'tgz') {
    const tar = require('node:zlib').gunzipSync(bytes, { maxOutputLength: 64 * MiB });
    list(tar, '/preview.tar');
  } else {
    const format = ['7z','tar'].includes(ext) ? ext : 'zip';
    list(bytes, '/preview.' + format);
  }
  const names = Buffer.from(output).toString('utf8').split(/\r?\n/).filter(line => line.startsWith('Path = ')).map(line => line.slice(7));
  return names.length ? { html: listing(names) } : undefined;
}

async function zippedDocument(ext, bytes) {
  const { unzipSync, strFromU8 } = require('fflate');
  let remaining = 8 * MiB;
  const files = unzipSync(bytes, { filter: f => {
    if (!/^(?:word\/document\.xml|content\.(?:xml|json)|ppt\/slides\/slide1\.xml|.+\.x?html?)$/i.test(f.name)) return false;
    if (f.originalSize > remaining) return false;
    remaining -= f.originalSize;
    return true;
  }});
  const xml = name => strFromU8(files[name]);
  if (ext === 'epub') {
    const names = Object.keys(files).filter(n => /\.x?html?$/i.test(n));
    for (const n of names) {
      const body = markup(xml(n).slice(0, 90000));
      if (body.replace(/<[^>]+>/g,'').trim().length > 60) return { html: body };
    }
    return { html: listing(names) };
  }
  if (ext === 'xmind' && files['content.json']) {
    const names = [];
    const visit = (node, depth) => {
      if (!node || depth > 14 || names.length > 60) return;
      names.push('  '.repeat(depth) + String(node.title ?? '').slice(0, 160));
      for (const item of node.children?.attached ?? []) visit(item,depth+1);
    };
    for (const sheet of JSON.parse(xml('content.json'))) visit(sheet.rootTopic, 0);
    return { html: '<pre>' + esc(names.join('\n')) + '</pre>' };
  }
  const source = xml(ext === 'xmind' ? 'content.xml' : 'word/document.xml');
  const paragraphs = ext === 'xmind' ? source.match(/<title\b[^>]*>[\s\S]*?<\/title>/g)
    : source.match(/<w:p\b[^>]*>[\s\S]*?<\/w:p>/g);
  const html = (paragraphs ?? []).slice(0, 45).map(p => {
    const tag = /w:pStyle\b[^>]*Heading/i.test(p) ? 'h2' : 'p';
    const line = ext === 'xmind' ? p : (p.match(/<w:t\b[^>]*>[\s\S]*?<\/w:t>/g) ?? []).join('');
    return '<' + tag + '>' + esc(require('entities').decodeXML(line.replace(/<[^>]*>/g,'')).slice(0, 1000)) + '</' + tag + '>';
  }).join('');
  return { html };
}

async function prepare({ext, bytes, text}) {
  if (typeof text === 'string') return renderText(ext, text);
  const data = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (ext === 'pdf') return pdf(data);
  if (ext === 'xhtml') return renderText(ext, data.toString('utf8'));
  if (['xlsx','xlsm','xls','ods','csv','tsv'].includes(ext)) {
    const xlsx = require('xlsx');
    const book = xlsx.read(data, { type:'buffer', sheetRows:36, sheets:0, codepage:65001, cellHTML:false, bookVBA:false });
    const sheet = book.Sheets[book.SheetNames[0]];
    if (!sheet?.['!ref']) return;
    const range = xlsx.utils.decode_range(sheet['!ref']);
    range.e.c = Math.min(range.e.c, range.s.c + 17);
    range.e.r = Math.min(range.e.r, range.s.r + 35);
    return { html: table(xlsx.utils.sheet_to_json(sheet,{ header:1, raw:false, range })) };
  }
  if (ext === 'parquet') {
    const { parquetReadObjects, parquetMetadataAsync } = require('hyparquet');
    const file = data.buffer;
    const metadata = await parquetMetadataAsync(file);
    const rows = await parquetReadObjects({ file, metadata, rowStart:0, rowEnd:Math.min(35,Number(metadata.num_rows)), rowFormat:'object' });
    return { html: table([Object.keys(rows[0] ?? {}), ...rows.map(row => Object.values(row))]) };
  }
  if (['docx','dotx','xmind','epub'].includes(ext)) return zippedDocument(ext, data);
  if (['zip','jar','apk','vsix','crx','tar','gz','tgz','7z','rar'].includes(ext)) return archive(ext, data);
  if (['ttf','otf','woff','woff2'].includes(ext)) {
    const url = dataUrl('font/' + ext, data);
    return { html: '<style>@font-face{font-family:FveSample;src:url("' + url + '")}</style>' +
      '<div style="font:42px/1.6 FveSample">Aa Bb Cc Dd Ee Ff Gg<br>Hh Ii Jj Kk Ll Mm Nn<br>Oo Pp Qq Rr Ss Tt<br>Uu Vv Ww Xx Yy Zz<br>0123456789</div>' };
  }
  if (ext === 'pptx' || ext === 'pptm') {
    const { Presentation } = require('./pptx');
    const slide = new Presentation(data).slide(0);
    if (!slide) return;
    const html = slide.objects.filter(o => !o.hidden).slice(0, 48).map(o => {
      const lines = o.paragraphs.map(line => line.map(f => f.value).join(''));
      const content = lines.map(line => '<p>' + cell(line) + '</p>').join('');
      const picture = /^data:image\/(?:png|jpeg|gif|webp);base64,[A-Za-z0-9+/=]+$/.test(o.image) ? image(o.image) : '';
      return content + picture;
    }).join('');
    return { html, slide, cost: JSON.stringify(slide).length * 2 };
  }
  return renderImage(ext, data);
}

parentPort.on('message', async message => {
  try {
    const frame = await prepare(message);
    const cost = (frame?.cost || 0) + 2 * ((frame?.html?.length || 0) + (frame?.src?.length || 0));
    if (!frame || cost > 24 * MiB) throw Error('Preview unavailable or too large');
    parentPort.postMessage({ frame: { ...frame, cost } });
  } catch (error) {
    parentPort.postMessage({ error: String(error.message).slice(0,160) });
  }
});
