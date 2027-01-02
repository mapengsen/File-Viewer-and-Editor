const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createRequire } = require('node:module');
const { join } = require('node:path');
const { readFileSync } = require('node:fs');

const office = join(__dirname, '../integrations/office-viewer');
const esbuild = createRequire(join(office, 'package.json'))('esbuild');
const source = readFileSync(join(office, 'vditor/src/ts/markdown/colorMarkdown.ts'), 'utf8');
const mod = { exports: {} };
new Function('module', esbuild.transformSync(source, { loader: 'ts', format: 'cjs' }).code)(mod);
const { isDefaultBlack, colorMarkdown } = mod.exports;

test('only opaque black is the default foreground', () => {
  for (const color of [' Black ', '#000', '#000f', '#000000', ' #000000FF ', 'rgb(0, 0, 0)',
    'RGBA( 0 ,0, 0, 1.0 )', 'rgb(0 0 0 / 100%)']) assert.ok(isDefaultBlack(color), color);
  for (const color of ['#0000', '#00000080', '#000001', 'rgba(0, 0, 0, .5)', 'red', 'transparent']) {
    assert.ok(!isDefaultBlack(color), color);
  }
});

test('color encoding preserves math and code while escaping surrounding Markdown punctuation', () => {
  const literal = [
    '$\\mathcal{I}$', '$\\tau_i$', "$x'_{1}$", '$a \\$ b & c < d > e * f_1 ~ [g] ! | h$',
    '$$\n\\alpha_i & \\beta^* \\\\\n|x| < y\n$$',
    '\x60array[i_j] * !a & b < c > d ~ | $v$ \\cmd\x60',
    '\x60\x60a\x60b_c\x60\x60',
    '\x60\x60\x60js\nconst x_y = arr[i] && a < b\n\x60\x60\x60',
    '~~~txt\n* [a_b] ~ |\n~~~',
  ].join('\n');
  assert.equal(colorMarkdown('color:red', '*_[\n' + literal + '\n!|]'),
    '<span style="color:red">&#42;&#95;&#91;\n' + literal + '\n&#33;&#124;&#93;</span>');
});

test('escaped, unmatched and cross-line dollars do not suppress escaping', () => {
  assert.equal(colorMarkdown('color:red', '\\$a_b\\$ $\\alpha$ $x_y\nz_a$'),
    '<span style="color:red">&#92;$a&#95;b&#92;$ $\\alpha$ $x&#95;y\nz&#95;a$</span>');
});
