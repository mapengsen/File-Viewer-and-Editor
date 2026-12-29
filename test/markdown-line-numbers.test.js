const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

const rootDir = join(__dirname, '..');
const officeDir = join(rootDir, 'integrations/office-viewer');

test('Markdown line numbers setting defaults to true and is wired into toolbar, styles, and provider sync', () => {
  const pkg = JSON.parse(readFileSync(join(rootDir, 'package.json'), 'utf8'));
  const markdownProps = pkg.contributes.configuration.find(section => section.title === 'Markdown')?.properties;
  assert.ok(markdownProps?.['fileEditor.showLineNumbers'], 'Missing fileEditor.showLineNumbers configuration');
  assert.equal(markdownProps['fileEditor.showLineNumbers'].type, 'boolean');
  assert.equal(markdownProps['fileEditor.showLineNumbers'].default, true);

  const providerSrc = readFileSync(join(officeDir, 'src/provider/markdownEditorProvider.ts'), 'utf8');
  assert.match(providerSrc, /'showLineNumbers'/);
  assert.match(providerSrc, /showLineNumbers:\s*configuration\.get<boolean>\("showLineNumbers",\s*true\)/);
  assert.match(providerSrc, /\.on\("showLineNumbers"/);

  const utilSrc = readFileSync(join(officeDir, 'resource/markdown/util.js'), 'utf8');
  assert.match(utilSrc, /export function getToolbar\(\{\s*colors,\s*editingMode,\s*lineMark,\s*lineNumbers\s*\}\)/);

  const indexJs = readFileSync(join(officeDir, 'resource/markdown/index.js'), 'utf8');
  assert.match(indexJs, /config\.showLineNumbers !== false/);
  assert.match(indexJs, /createLineNumbersToolbarItem/);
  assert.match(indexJs, /bindMarkdownLineNumbers/);

  const css = readFileSync(join(officeDir, 'resource/markdown/index.css'), 'utf8');
  assert.match(css, /#vditor\[data-line-numbers="true"\]\s+\.vditor-reset/);
  assert.match(css, /\.vditor-line-numbers__item--active/);

  assert.match(css, /padding-inline: 3px/);
  assert.match(css, /var\(--line-number-width/);
  const numbers = readFileSync(join(officeDir, 'resource/markdown/lineNumbers.js'), 'utf8');
  assert.match(numbers, /setProperty\('--line-number-width'/);

  const bootstrap = readFileSync(join(officeDir, 'resource/markdown/dist/bootstrap.min.js'), 'utf8');
  assert.match(bootstrap, /line-numbers/);
  assert.match(bootstrap, /vditor-line-numbers/);
});
