const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createRequire } = require('node:module');
const { join } = require('node:path');
const { strToU8, zipSync } = require('fflate');
const { DOMParser, XMLSerializer } = require('@xmldom/xmldom');

// Bundle the browser reader just as the webview does. ExcelJS's browser entry
// cannot be imported directly by Node.
const office = join(__dirname, '../integrations/office-viewer');
const officeRequire = createRequire(join(office, 'package.json'));
const build = officeRequire('esbuild').buildSync({
  entryPoints: [join(office, 'src/react/view/excel/excel_reader.ts')],
  platform: 'node', bundle: true, write: false,
});
const reader = { exports: {} };
new Function('module', 'require', 'DOMParser', 'XMLSerializer', build.outputFiles[0].text)(
  reader, officeRequire, DOMParser, XMLSerializer,
);

function workbook(target) {
  const ns = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const rels = 'http://schemas.openxmlformats.org/package/2006/relationships';
  return zipSync({
    'xl/workbook.xml': strToU8(`<workbook xmlns="${ns}" xmlns:r="${rel}">
      <sheets><sheet name="Data" sheetId="1" r:id="sheet"/></sheets></workbook>`),
    'xl/_rels/workbook.xml.rels': strToU8(`<Relationships xmlns="${rels}">
      <Relationship Id="sheet" Type="${rel}/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`),
    'xl/worksheets/sheet1.xml': strToU8(`<worksheet xmlns="${ns}" xmlns:r="${rel}">
      <sheetData>
        <row r="1"><c r="A1" t="inlineStr"><is><t>Title</t></is></c></row>
        <row r="2"><c r="A2" t="inlineStr"><is><t>Example</t></is></c></row>
      </sheetData>
      <hyperlinks><hyperlink ref="A2" r:id="link"/></hyperlinks>
      <tableParts count="1"><tablePart r:id="table"/></tableParts></worksheet>`),
    'xl/worksheets/_rels/sheet1.xml.rels': strToU8(`<Relationships xmlns="${rels}">
      <Relationship Id="table" Type="${rel}/table" Target="${target}"/>
      <Relationship Id="link" Type="${rel}/hyperlink" TargetMode="External" Target="/xl/tables/table1.xml"/>
      </Relationships>`),
    'xl/tables/table1.xml': strToU8(`<table xmlns="${ns}" id="1" name="DataTable" displayName="DataTable" ref="A1:A2">
      <tableColumns count="1"><tableColumn id="1" name="Title"/></tableColumns></table>`),
  });
}

for (const target of ['/xl/tables/table1.xml', '../tables/table1.xml']) {
  test(`opens an XLSX table at ${target} without changing hyperlinks or input bytes`, async () => {
    const input = workbook(target);
    const before = input.slice();
    const { sheets } = await reader.exports.loadSheets(input.buffer, '.xlsx');
    assert.deepEqual(input, before);
    assert.equal(sheets.length, 1);
    assert.equal(sheets[0].name, 'Data');
    assert.equal(sheets[0].rows[1].cells[0].text, 'Example');
    assert.equal(sheets[0].hyperlinks['1_0'].link, '/xl/tables/table1.xml');
  });
}
