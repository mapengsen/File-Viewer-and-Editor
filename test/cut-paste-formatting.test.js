const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const vm = require('node:vm');
const { zipSync, strToU8 } = require('fflate');
const { Presentation } = require('../src/pptx');

const rootDir = join(__dirname, '..');
const officeDir = join(rootDir, 'integrations/office-viewer');
const esbuild = require(join(officeDir, 'node_modules/esbuild'));

function loadExcelCore() {
  const result = esbuild.buildSync({
    stdin: {
      contents: `
        export { Rows } from './row';
        export { CellRange } from './cell_range';
        export { default as DataProxy } from './data_proxy';
      `,
      resolveDir: join(officeDir, 'src/react/view/excel/x-spreadsheet/core'),
      loader: 'js',
    },
    bundle: true,
    format: 'cjs',
    platform: 'browser',
    write: false,
  });
  const mod = { exports: {} };
  const sandbox = {
    module: mod,
    exports: mod.exports,
    window: {
      x_spreadsheet: {},
      devicePixelRatio: 1,
    },
    document: {
      createElement: () => ({ style: {}, getContext: () => ({ measureText: () => ({ width: 50 }) }) }),
    },
    navigator: {},
    console,
    setTimeout,
    clearTimeout,
  };
  vm.runInNewContext(result.outputFiles[0].text, sandbox);
  return mod.exports;
}

function makeDeck(text = 'Hello world') {
  const namespaces = 'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" ' +
    'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" ' +
    'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
  const slideXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sld ${namespaces}>
  <p:cSld>
    <p:spTree>
      <p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>
      <p:grpSpPr/>
      <p:sp>
        <p:nvSpPr><p:cNvPr id="2" name="Box 1"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr>
        <p:spPr>
          <a:xfrm><a:off x="0" y="0"/><a:ext cx="4000000" cy="1000000"/></a:xfrm>
          <a:prstGeom prst="rect"><a:avLst/></a:prstGeom>
        </p:spPr>
        <p:txBody>
          <a:bodyPr/>
          <a:lstStyle/>
          <a:p><a:r><a:rPr sz="1800"/><a:t>${text}</a:t></a:r></a:p>
        </p:txBody>
      </p:sp>
      <p:sp>
        <p:nvSpPr><p:cNvPr id="3" name="Box 2"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr>
        <p:spPr>
          <a:xfrm><a:off x="0" y="1500000"/><a:ext cx="4000000" cy="1000000"/></a:xfrm>
          <a:prstGeom prst="rect"><a:avLst/></a:prstGeom>
        </p:spPr>
        <p:txBody>
          <a:bodyPr/>
          <a:lstStyle/>
          <a:p><a:r><a:rPr sz="1800"/><a:t>Target</a:t></a:r></a:p>
        </p:txBody>
      </p:sp>
    </p:spTree>
  </p:cSld>
</p:sld>`;
  const bytes = zipSync({
    '[Content_Types].xml': strToU8('<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>'),
    '_rels/.rels': strToU8(`<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/>
</Relationships>`),
    'ppt/presentation.xml': strToU8(`<?xml version="1.0" encoding="UTF-8"?>
<p:presentation ${namespaces}>
  <p:sldIdLst><p:sldId id="256" r:id="rId1"/></p:sldIdLst>
  <p:sldSz cx="9144000" cy="5143500"/>
</p:presentation>`),
    'ppt/_rels/presentation.xml.rels': strToU8(`<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide1.xml"/>
</Relationships>`),
    'ppt/slides/slide1.xml': strToU8(slideXml),
  });
  return new Presentation(bytes);
}

test('Excel Rows.cutPaste preserves cell text and styles even when source and destination overlap', () => {
  const { Rows, CellRange } = loadExcelCore();

  const rows = new Rows({ len: 10, height: 25 });
  rows.setCell(0, 0, { text: 'Red', style: 1 }, 'all');
  rows.setCell(0, 1, { text: 'Purple', style: 2 }, 'all');
  rows.setCell(1, 0, { text: 'Green', style: 3 }, 'all');
  rows.setCell(1, 1, { text: 'Blue', style: 4 }, 'all');

  // Overlapping cut: A1:B2 -> B1:C2 (overlaps column B)
  rows.cutPaste(new CellRange(0, 0, 1, 1), new CellRange(0, 1, 1, 2));

  assert.equal(rows.getCell(0, 0)?.text, undefined);
  assert.equal(rows.getCell(0, 0)?.style, undefined);
  assert.equal(rows.getCell(1, 0)?.text, undefined);
  assert.equal(rows.getCell(0, 1)?.text, 'Red');
  assert.equal(rows.getCell(0, 1)?.style, 1);
  assert.equal(rows.getCell(0, 2)?.text, 'Purple');
  assert.equal(rows.getCell(0, 2)?.style, 2);
  assert.equal(rows.getCell(1, 1)?.text, 'Green');
  assert.equal(rows.getCell(1, 1)?.style, 3);
  assert.equal(rows.getCell(1, 2)?.text, 'Blue');
  assert.equal(rows.getCell(1, 2)?.style, 4);
});

test('Excel DataProxy.pasteFromSheet transfers cell colors/backgrounds across sheets and clears cut source', () => {
  const { DataProxy, CellRange } = loadExcelCore();

  const sheet1 = new DataProxy('Sheet1', {});
  const sheet2 = new DataProxy('Sheet2', {});
  const styleIdx = sheet1.addStyle({
    color: '#956fe7',
    bgcolor: '#ffe599',
    font: { bold: true },
  });
  sheet1.rows.setCell(0, 0, { text: 'StyledCell', style: styleIdx }, 'all');
  sheet1.selector.range = new CellRange(0, 0, 0, 0);
  sheet1.cut();

  sheet2.selector.range = new CellRange(2, 3, 2, 3);
  const ok = sheet2.pasteFromSheet(sheet1, new CellRange(0, 0, 0, 0), 'cut', 'all');
  assert.equal(ok, true);

  // Source cell on Sheet1 is cleared
  assert.equal(sheet1.rows.getCell(0, 0)?.text, undefined);
  assert.equal(sheet1.clipboard.isClear(), true);

  // Destination cell on Sheet2 preserves text and exact style properties
  const dstCell = sheet2.rows.getCell(2, 3);
  assert.equal(dstCell?.text, 'StyledCell');
  const dstStyle = sheet2.getCellStyle(2, 3);
  assert.equal(dstStyle?.color, '#956fe7');
  assert.equal(dstStyle?.bgcolor, '#ffe599');
  assert.equal(dstStyle?.font?.bold, true);
});

test('Excel sheet wires window cut event, system clipboard export, and cross-sheet cut/paste with styles', () => {
  const sheetSrc = readFileSync(join(officeDir, 'src/react/view/excel/x-spreadsheet/component/sheet.js'), 'utf8');
  assert.match(sheetSrc, /bind\(window,\s*'cut'/);
  assert.match(sheetSrc, /function cut\(evt\)/);
  assert.match(sheetSrc, /data\.copyToSystemClipboard\(evt\)/);
  assert.match(sheetSrc, /pasteFromSheet/);
  assert.doesNotMatch(sheetSrc, /case 88:\s*\/\/\s*ctrl \+ x/);

  const proxySrc = readFileSync(join(officeDir, 'src/react/view/excel/x-spreadsheet/core/data_proxy.js'), 'utf8');
  assert.match(proxySrc, /pasteFromSheet\(srcData,\s*srcRange/);
  assert.match(proxySrc, /this\.addStyle\(helper\.cloneDeep\(styleObj\)\)/);
});

test('HTML design editor binds cutStyledText and writes styled clipboard payload', () => {
  const designSrc = readFileSync(join(rootDir, 'media/design.js'), 'utf8');
  assert.match(designSrc, /page\.addEventListener\('cut',\s*cutStyledText\)/);
  assert.match(designSrc, /function cutStyledText\(event\)/);
  assert.match(designSrc, /styledClipboardSelection\(page,\s*range,\s*resources\.originalValue\)/);
});

test('Markdown bundles include formatted copy ancestor wrapping and HTML paste color preservation', () => {
  const wikilinkCopy = readFileSync(join(officeDir, 'vditor/src/ts/util/wikilinkCopy.ts'), 'utf8');
  assert.match(wikilinkCopy, /export const cloneFormattedCopyContents/);
  assert.match(wikilinkCopy, /data-vditor-copy="1"/);
  assert.match(wikilinkCopy, /data-vscode-file-editor-copy=""/);

  const inlineColors = readFileSync(join(officeDir, 'vditor/src/ts/markdown/inlineColors.ts'), 'utf8');
  assert.match(inlineColors, /export function withHtmlColorTokens/);

  const fixBehavior = readFileSync(join(officeDir, 'vditor/src/ts/util/fixBrowserBehavior.ts'), 'utf8');
  assert.match(fixBehavior, /withHtmlColorTokens\(rawTextHTML/);
  assert.match(fixBehavior, /rawTextHTML\.includes\("data-vditor-copy"\)/);

  const builtVditor = readFileSync(join(officeDir, 'vditor/dist/index.min.js'), 'utf8');
  assert.match(builtVditor, /data-vditor-copy/);
  assert.match(builtVditor, /data-vscode-file-editor-copy/);
});

test('PowerPoint paste applies character styles alongside text edits and serializes to DrawingML', () => {
  const deck = makeDeck('Styled');
  const slide = deck.slide(0);
  const [box1, box2] = slide.objects;
  const key1 = box1.paragraphs[0][0].key;
  const key2 = box2.paragraphs[0][0].key;

  // Format box1 with purple color, yellow highlight, and bold
  const formatChanges = [
    ...deck.format(0, [key1], 'color', '#956fe7'),
    ...deck.format(0, [key1], 'highlight', '#ffe599'),
    ...deck.format(0, [key1], 'bold', true),
  ];
  deck.applyStyles(formatChanges, false);

  // Simulate paste into box2 applying both text and character styles
  const textChanges = deck.textChanges(0, [{ key: key2, value: 'Styled' }]);
  assert.equal(textChanges.length, 1);
  deck.set(key2, 'Styled');
  const pasteStyleChanges = [
    ...deck.format(0, [key2], 'color', '#956fe7'),
    ...deck.format(0, [key2], 'highlight', '#ffe599'),
    ...deck.format(0, [key2], 'bold', true),
  ];
  deck.applyStyles(pasteStyleChanges, false);

  const reopened = new Presentation(deck.serialize());
  const reopenedBox2 = reopened.slide(0).objects[1];
  const part = reopenedBox2.paragraphs[0][0];
  assert.equal(part.value, 'Styled');
  assert.equal(part.style.color.toLowerCase(), '#956fe7');
  assert.equal(part.style.highlight.toLowerCase(), '#ffe599');
  assert.equal(part.style.bold, true);

  // Verify PowerPoint inline handler wires copy, cut, and styled paste
  const inlineSrc = readFileSync(join(rootDir, 'media/powerpoint-inline.js'), 'utf8');
  assert.match(inlineSrc, /canvas\.addEventListener\('copy'/);
  assert.match(inlineSrc, /canvas\.addEventListener\('cut'/);
  assert.match(inlineSrc, /data-pptx-style/);
  assert.match(inlineSrc, /parsePastedStyle/);
  assert.match(inlineSrc, /data-file-editor-cut/);
  assert.match(inlineSrc, /fileEditorGetPasteFormat/);
});

test('Paste format setting defaults to moderate with 3 options and is wired across settings UI and editors', () => {
  const pkg = JSON.parse(readFileSync(join(rootDir, 'package.json'), 'utf8'));
  const markdownProps = pkg.contributes.configuration.find(section => section.title === 'Markdown')?.properties;
  const setting = markdownProps?.['fileEditor.pasteFormat'];
  assert.ok(setting, 'Missing fileEditor.pasteFormat configuration');
  assert.deepEqual(setting.enum, ['withFormat', 'plainText', 'moderate']);
  assert.equal(setting.default, 'moderate');

  const panelSrc = readFileSync(join(officeDir, 'vditor/src/ts/ui/settingsPanel.ts'), 'utf8');
  assert.match(panelSrc, /PASTE_FORMAT_KEY/);
  assert.match(panelSrc, /getPasteFormatOptions\(\)/);

  const zhI18n = readFileSync(join(officeDir, 'vditor/src/js/i18n/zh_CN.js'), 'utf8');
  assert.match(zhI18n, /'pasteFormat':\s*'粘贴格式'/);
  assert.match(zhI18n, /'pasteFormatWithFormat':\s*'带有原格式'/);
  assert.match(zhI18n, /'pasteFormatPlainText':\s*'不带原格式'/);
  assert.match(zhI18n, /'pasteFormatModerate':\s*'适中'/);

  const inlineColorsSrc = readFileSync(join(officeDir, 'vditor/src/ts/markdown/inlineColors.ts'), 'utf8');
  assert.match(inlineColorsSrc, /clearableInlineFormat/);
  assert.match(inlineColorsSrc, /span\[data-type='code'\]/);
  assert.match(inlineColorsSrc, /\.vditor-ir__node\[data-type='code'\]/);

  const builtVditor = readFileSync(join(officeDir, 'vditor/dist/index.min.js'), 'utf8');
  assert.match(builtVditor, /pasteFormat/);
  assert.match(builtVditor, /data-file-editor-cut/);
});
