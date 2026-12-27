const { test } = require('node:test');
const assert = require('node:assert/strict');
const { existsSync, readFileSync, statSync } = require('node:fs');
const { join } = require('node:path');
const { zipSync, unzipSync, strToU8 } = require('fflate');
const { Presentation } = require('../src/pptx');

const rootDir = join(__dirname, '..');
const officeDir = join(rootDir, 'integrations/office-viewer');
const imageDetailsDir = join(rootDir, 'integrations/image-details');

test('Extension startup bundles split heavy lazy chunks and stay compact', () => {
  const officeMain = join(officeDir, 'out/extension.js');
  const officeExport = join(officeDir, 'out/markdownExport.js');
  const officeArchives = join(officeDir, 'out/archiveHandlers.js');
  const officeLangs = join(officeDir, 'out/languageProviders.js');
  const officeJszip = join(officeDir, 'out/node_modules/jszip.js');
  const imageMain = join(imageDetailsDir, 'dist/extension.js');
  const imageResize = join(imageDetailsDir, 'dist/imageResize.js');
  const imageInspection = join(imageDetailsDir, 'dist/utils/imageInspection.js');

  for (const file of [officeMain, officeExport, officeArchives, officeLangs, officeJszip, imageMain, imageResize, imageInspection]) {
    assert.equal(existsSync(file), true, `Expected built bundle: ${file}`);
  }

  // Startup entrypoints must stay well below 1 MB (down from 9.88 MB and 2.33 MB)
  assert.ok(statSync(officeMain).size < 600 * 1024, `office-viewer/out/extension.js too large: ${statSync(officeMain).size}`);
  assert.ok(statSync(imageMain).size < 600 * 1024, `image-details/dist/extension.js too large: ${statSync(imageMain).size}`);
});

test('bundled HTML and PowerPoint parsers work independently', () => {
  const { parseSource } = require('../out/html');
  const doc = '<html><body><p>图表</p></body></html>';
  assert.equal(parseSource(doc).bodyHtml, '<p>图表</p>');
  assert.deepEqual(parseSource(doc), require('../src/html').parseSource(doc));
  assert.equal(typeof require('../out/pptx').Presentation, 'function');
});

test('Markdown parallel preload template, bundled bootstrap, and lazy CodeMirror language chunks are intact', () => {
  const mdDir = join(officeDir, 'resource/markdown');
  const indexHtml = readFileSync(join(mdDir, 'index.html'), 'utf8');
  assert.match(indexHtml, /<script defer id="vditorI18nScript\{\{vditorLang\}\}" src="dist\/js\/i18n\/\{\{vditorLang\}\}\.js"><\/script>/);
  assert.match(indexHtml, /<script defer id="vditorLuteScript" src="dist\/js\/lute\/lute\.min\.js"><\/script>/);
  assert.match(indexHtml, /<script defer src="dist\/index\.min\.js"><\/script>/);
  assert.match(indexHtml, /<script defer src="dist\/bootstrap\.min\.js"><\/script>/);
  assert.match(indexHtml, /<script id="vditor-initial-payload" type="application\/json">\{\{initialOpenPayload\}\}<\/script>/);

  assert.equal(existsSync(join(mdDir, 'dist/bootstrap.min.js')), true);
  assert.ok(statSync(join(mdDir, 'dist/index.min.js')).size < 2 * 1024 * 1024);

  const expectedLangChunks = [
    'javascript', 'python', 'json', 'html', 'css', 'markdown', 'cpp', 'java',
    'rust', 'go', 'sql', 'xml', 'yaml', 'php', 'wast', 'mermaid', 'latex', 'shell', 'legacy',
  ];
  for (const chunk of expectedLangChunks) {
    const file = join(mdDir, `dist/js/cm-langs/${chunk}.js`);
    assert.equal(existsSync(file), true, `Missing CodeMirror lazy language chunk: ${chunk}.js`);
    assert.ok(statSync(file).size > 200, `Empty CodeMirror lazy language chunk: ${chunk}.js`);
  }
});

test('React webview Vite manifest covers all 13 viewer routes for modulepreload', () => {
  const manifestPath = join(officeDir, 'out/webview/manifest.json');
  assert.equal(existsSync(manifestPath), true);
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  const expectedEntries = [
    'src/react/view/compress/Zip.tsx',
    'src/react/view/excel/Excel.tsx',
    'src/react/view/image/Image.tsx',
    'src/react/view/svg/SvgViewer.tsx',
    'src/react/view/word/Word.tsx',
    'src/react/view/powerpoint/PowerPoint.tsx',
    'src/react/view/fontViewer/FontViewer.tsx',
    'src/react/view/epub/Epub.tsx',
    'src/react/view/icns/IcnsViewer.tsx',
    'src/react/view/psd/PsdViewer.tsx',
    'src/react/view/xmind/XmindViewer.tsx',
    'src/react/view/parquet/Parquet.tsx',
    'src/react/view/toml/TomlEditor.tsx',
  ];
  for (const entry of expectedEntries) {
    assert.ok(manifest[entry]?.file, `Missing Vite manifest entry for ${entry}`);
  }
});

test('PPTX Presentation defers non-XML media decompression until needed and preserves untouched media on save', () => {
  const ns = 'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" ' +
    'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" ' +
    'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
  const relType = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/';
  const mediaSlide1 = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3]);
  const mediaSlide2 = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 9, 8, 7, 6, 5]);

  const bytes = zipSync({
    '[Content_Types].xml': strToU8('<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>'),
    '_rels/.rels': strToU8(`<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Type="${relType}officeDocument" Target="ppt/presentation.xml"/></Relationships>`),
    'ppt/presentation.xml': strToU8(`<p:presentation ${ns}><p:sldIdLst><p:sldId id="256" r:id="s1"/><p:sldId id="257" r:id="s2"/></p:sldIdLst><p:sldSz cx="9144000" cy="6858000"/></p:presentation>`),
    'ppt/_rels/presentation.xml.rels': strToU8(`<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="s1" Type="${relType}slide" Target="slides/slide1.xml"/><Relationship Id="s2" Type="${relType}slide" Target="slides/slide2.xml"/></Relationships>`),
    'ppt/slides/slide1.xml': strToU8(`<p:sld ${ns}><p:cSld><p:spTree><p:sp><p:nvSpPr><p:cNvPr id="2" name="Title"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="1000" cy="1000"/></a:xfrm></p:spPr><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:t>Hello</a:t></a:r></a:p></p:txBody></p:sp><p:pic><p:nvPicPr><p:cNvPr id="3" name="Pic1"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="img1"/></p:blipFill><p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="1000" cy="1000"/></a:xfrm></p:spPr></p:pic></p:spTree></p:cSld></p:sld>`),
    'ppt/slides/_rels/slide1.xml.rels': strToU8(`<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="img1" Type="${relType}image" Target="../media/image1.png"/></Relationships>`),
    'ppt/slides/slide2.xml': strToU8(`<p:sld ${ns}><p:cSld><p:spTree><p:pic><p:nvPicPr><p:cNvPr id="4" name="Pic2"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="img2"/></p:blipFill><p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="1000" cy="1000"/></a:xfrm></p:spPr></p:pic></p:spTree></p:cSld></p:sld>`),
    'ppt/slides/_rels/slide2.xml.rels': strToU8(`<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="img2" Type="${relType}image" Target="../media/image2.png"/></Relationships>`),
    'ppt/media/image1.png': mediaSlide1,
    'ppt/media/image2.png': mediaSlide2,
  });

  const deck = new Presentation(bytes);
  // Before viewing any slide, both media entries are lazy getters (not yet inflated)
  assert.equal(typeof Object.getOwnPropertyDescriptor(deck.entries, 'ppt/media/image1.png').get, 'function');
  assert.equal(typeof Object.getOwnPropertyDescriptor(deck.entries, 'ppt/media/image2.png').get, 'function');

  // Viewing slide 0 inflates ONLY image1.png; image2.png stays deferred!
  const slide0 = deck.slide(0);
  assert.match(slide0.objects[1].image, /^data:image\/png;base64,/);
  assert.equal(Object.getOwnPropertyDescriptor(deck.entries, 'ppt/media/image1.png').get, undefined);
  assert.equal(typeof Object.getOwnPropertyDescriptor(deck.entries, 'ppt/media/image2.png').get, 'function');

  // Editing text on slide 0 and serializing preserves untouched slide 2 media byte-for-byte
  const key = slide0.objects[0].paragraphs[0][0].key;
  assert.equal(deck.set(key, 'Updated Slide 1'), true);
  const savedEntries = unzipSync(deck.serialize());
  assert.deepEqual(savedEntries['ppt/media/image1.png'], mediaSlide1);
  assert.deepEqual(savedEntries['ppt/media/image2.png'], mediaSlide2);
});
