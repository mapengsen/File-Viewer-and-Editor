const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createRequire } = require('node:module');
const { join } = require('node:path');
const parse5 = require('parse5');

const officeDir = join(__dirname, '../integrations/office-viewer');
const officeRequire = createRequire(join(officeDir, 'package.json'));

// Load real Lute engine used by Vditor
require(join(officeDir, 'vditor/src/js/lute/lute.min.js'));

// Minimal standards-compliant DOM over parse5 for setLute (blankLines + inlineColors)
class MiniNode {
  constructor(nodeType) {
    this.nodeType = nodeType;
    this.parentNode = null;
    this.childNodes = [];
  }
  get parentElement() {
    return this.parentNode && this.parentNode.nodeType === 1 ? this.parentNode : null;
  }
  get firstChild() { return this.childNodes[0] || null; }
  get lastChild() { return this.childNodes[this.childNodes.length - 1] || null; }
  get children() { return this.childNodes.filter(n => n.nodeType === 1); }
  get lastElementChild() {
    for (let i = this.childNodes.length - 1; i >= 0; i--) {
      if (this.childNodes[i].nodeType === 1) return this.childNodes[i];
    }
    return null;
  }
  get previousSibling() {
    if (!this.parentNode) return null;
    const idx = this.parentNode.childNodes.indexOf(this);
    return idx > 0 ? this.parentNode.childNodes[idx - 1] : null;
  }
  get nextSibling() {
    if (!this.parentNode) return null;
    const idx = this.parentNode.childNodes.indexOf(this);
    return idx >= 0 && idx < this.parentNode.childNodes.length - 1 ? this.parentNode.childNodes[idx + 1] : null;
  }
  _adopt(item) {
    if (typeof item === 'string') return new MiniText(item);
    if (item.nodeType === 11) {
      const kids = [...item.childNodes];
      item.childNodes = [];
      kids.forEach(k => { k.parentNode = null; });
      return kids;
    }
    if (item.parentNode) item.remove();
    return item;
  }
  append(...items) {
    for (const item of items) {
      const adopted = this._adopt(item);
      for (const node of Array.isArray(adopted) ? adopted : [adopted]) {
        node.parentNode = this;
        this.childNodes.push(node);
      }
    }
  }
  before(...items) {
    if (!this.parentNode) return;
    const parent = this.parentNode;
    const idx = parent.childNodes.indexOf(this);
    const toInsert = [];
    for (const item of items) {
      const adopted = this._adopt(item);
      for (const n of Array.isArray(adopted) ? adopted : [adopted]) {
        n.parentNode = parent;
        toInsert.push(n);
      }
    }
    parent.childNodes.splice(idx, 0, ...toInsert);
  }
  after(...items) {
    if (!this.parentNode) return;
    const parent = this.parentNode;
    const idx = parent.childNodes.indexOf(this);
    const toInsert = [];
    for (const item of items) {
      const adopted = this._adopt(item);
      for (const n of Array.isArray(adopted) ? adopted : [adopted]) {
        n.parentNode = parent;
        toInsert.push(n);
      }
    }
    parent.childNodes.splice(idx + 1, 0, ...toInsert);
  }
  replaceWith(...items) {
    if (!this.parentNode) return;
    this.before(...items);
    this.remove();
  }
  remove() {
    if (!this.parentNode) return;
    const idx = this.parentNode.childNodes.indexOf(this);
    if (idx >= 0) this.parentNode.childNodes.splice(idx, 1);
    this.parentNode = null;
  }
  get textContent() {
    return this.childNodes.map(c => c.textContent).join('');
  }
  set textContent(val) {
    for (const c of this.childNodes) c.parentNode = null;
    this.childNodes = val ? [Object.assign(new MiniText(String(val)), { parentNode: this })] : [];
  }
  querySelectorAll(selector) {
    const results = [];
    const visit = node => {
      for (const child of node.childNodes) {
        if (child.nodeType === 1) {
          if (child.matches(selector)) results.push(child);
          visit(child);
        }
      }
    };
    visit(this);
    return results;
  }
  querySelector(selector) {
    return this.querySelectorAll(selector)[0] || null;
  }
}

class MiniText extends MiniNode {
  constructor(data = '') {
    super(3);
    this.data = String(data);
  }
  get length() { return this.data.length; }
  get textContent() { return this.data; }
  set textContent(v) { this.data = String(v); }
  cloneNode() { return new MiniText(this.data); }
}

class MiniFragment extends MiniNode {
  constructor() { super(11); }
  get innerHTML() { return serializeChildren(this); }
  set innerHTML(html) { setInnerHtml(this, html); }
  cloneNode(deep) {
    const frag = new MiniFragment();
    if (deep) this.childNodes.forEach(c => frag.append(c.cloneNode(true)));
    return frag;
  }
}

function matchesSimple(el, part) {
  const s = part.trim();
  if (s === '*') return true;
  // Support tag, .class, [attr], [attr='val']
  const tokens = s.match(/^[a-zA-Z0-9-]+|\.[a-zA-Z0-9_-]+|\[[^\]]+\]/g);
  if (!tokens) return false;
  for (const tok of tokens) {
    if (tok.startsWith('.')) {
      if (!el.classList.contains(tok.slice(1))) return false;
    } else if (tok.startsWith('[')) {
      const inner = tok.slice(1, -1);
      const eq = inner.indexOf('=');
      if (eq === -1) {
        if (!el.hasAttribute(inner.trim())) return false;
      } else {
        const name = inner.slice(0, eq).trim();
        const val = inner.slice(eq + 1).trim().replace(/^['"]|['"]$/g, '');
        if (el.getAttribute(name) !== val) return false;
      }
    } else {
      if (el.tagName !== tok.toUpperCase()) return false;
    }
  }
  return true;
}

class MiniElement extends MiniNode {
  constructor(tagName) {
    super(1);
    this.localName = tagName.toLowerCase();
    this.tagName = tagName.toUpperCase();
    this._attrs = new Map();
    if (this.localName === 'template') {
      this.content = new MiniFragment();
    }
  }
  get attributes() {
    return Array.from(this._attrs.entries()).map(([name, value]) => ({
      name,
      get value() { return value; },
      set value(v) { this._set(name, v); },
      _set: (n, v) => this._attrs.set(n, String(v)),
    }));
  }
  get classList() {
    return {
      contains: cls => (this._attrs.get('class') || '').split(/\s+/).includes(cls),
    };
  }
  getAttribute(name) {
    const k = name.toLowerCase();
    return this._attrs.has(k) ? this._attrs.get(k) : null;
  }
  setAttribute(name, value) { this._attrs.set(name.toLowerCase(), String(value)); }
  removeAttribute(name) { this._attrs.delete(name.toLowerCase()); }
  hasAttribute(name) { return this._attrs.has(name.toLowerCase()); }
  get innerHTML() {
    return this.localName === 'template' ? this.content.innerHTML : serializeChildren(this);
  }
  set innerHTML(html) {
    if (this.localName === 'template') this.content.innerHTML = html;
    else setInnerHtml(this, html);
  }
  matches(selector) {
    return selector.split(',').some(part => matchesSimple(this, part));
  }
  closest(selector) {
    for (let cur = this; cur && cur.nodeType === 1; cur = cur.parentElement) {
      if (cur.matches(selector)) return cur;
    }
    return null;
  }
  cloneNode(deep) {
    const copy = new MiniElement(this.localName);
    for (const [k, v] of this._attrs) copy._attrs.set(k, v);
    if (deep) {
      const src = this.localName === 'template' ? this.content : this;
      const dst = this.localName === 'template' ? copy.content : copy;
      src.childNodes.forEach(c => dst.append(c.cloneNode(true)));
    }
    return copy;
  }
}

function fromParse5(pNode) {
  if (pNode.nodeName === '#text') return new MiniText(pNode.value);
  if (pNode.nodeName.startsWith('#')) return null;
  const el = new MiniElement(pNode.tagName);
  for (const attr of pNode.attrs || []) el.setAttribute(attr.name, attr.value);
  const children = pNode.tagName === 'template' && pNode.content ? pNode.content.childNodes : pNode.childNodes;
  for (const child of children || []) {
    const conv = fromParse5(child);
    if (conv) (el.localName === 'template' ? el.content : el).append(conv);
  }
  return el;
}

function toParse5(node) {
  if (node.nodeType === 3) return { nodeName: '#text', value: node.data };
  if (node.nodeType === 1) {
    const el = {
      nodeName: node.localName,
      tagName: node.localName,
      attrs: Array.from(node._attrs.entries()).map(([name, value]) => ({ name, value })),
      namespaceURI: 'http://www.w3.org/1999/xhtml',
      childNodes: [],
    };
    for (const c of node.childNodes) {
      const child = toParse5(c);
      child.parentNode = el;
      el.childNodes.push(child);
    }
    return el;
  }
  return {
    nodeName: '#document-fragment',
    childNodes: node.childNodes.map(toParse5),
  };
}

function setInnerHtml(target, html) {
  for (const c of target.childNodes) c.parentNode = null;
  target.childNodes = [];
  const frag = parse5.parseFragment(String(html));
  for (const c of frag.childNodes) {
    const conv = fromParse5(c);
    if (conv) target.append(conv);
  }
}

function serializeChildren(target) {
  return parse5.serialize(toParse5({ nodeType: 11, childNodes: target.childNodes }));
}

const miniDocument = {
  createElement: tag => new MiniElement(tag),
  createDocumentFragment: () => new MiniFragment(),
  createTreeWalker(root) {
    const texts = [];
    const walk = n => {
      for (const c of n.childNodes || []) {
        if (c.nodeType === 3) texts.push(c);
        else walk(c);
      }
    };
    walk(root);
    let idx = -1;
    return {
      nextNode() {
        idx++;
        return idx < texts.length ? texts[idx] : null;
      },
    };
  },
};

const built = officeRequire('esbuild').buildSync({
  entryPoints: [join(officeDir, 'vditor/src/ts/markdown/setLute.ts')],
  platform: 'node',
  format: 'cjs',
  bundle: true,
  write: false,
  external: ['../util/instantHistory', '../util/selection'],
});

function createConfiguredLute() {
  globalThis.document = miniDocument;
  globalThis.Node = { ELEMENT_NODE: 1, TEXT_NODE: 3 };
  globalThis.NodeFilter = { SHOW_TEXT: 4 };
  globalThis.HTMLElement = MiniElement;
  globalThis.Element = MiniElement;
  globalThis.Text = MiniText;
  globalThis.CSS = { supports: () => true };

  const mod = { exports: {} };
  const stubRequire = id => {
    if (id === '../util/instantHistory' || id === '../util/selection') return {};
    return officeRequire(id);
  };
  new Function('module', 'exports', 'require', built.outputFiles[0].text)(mod, mod.exports, stubRequire);
  return mod.exports.setLute({
    headingAnchor: false,
    inlineMathDigit: true,
    autoSpace: false,
    toc: true,
    footnotes: true,
    fixTermTypo: false,
    codeBlockPreview: true,
    mathBlockPreview: true,
    sanitize: false,
    paragraphBeginningSpace: false,
    listStyle: false,
    linkBase: '',
    linkPrefix: '',
    mark: true,
  });
}

function stripBlockPreviews(html) {
  return html.replace(
    /(data-type="(?:code-block|math-block)"[^>]*>[\s\S]*?)<div class="vditor-(?:wysiwyg|ir)__preview"[\s\S]*?<\/div>/g,
    '$1',
  );
}

const emptyBlockRe = /<p data-block="0"><br><\/p>/g;

test('preserves trailing, interior, and leading blank lines across Markdown save and reopen in WYSIWYG and IR', () => {
  const lute = createConfiguredLute();

  for (const mode of ['wysiwyg', 'ir']) {
    const toDom = md => (mode === 'wysiwyg' ? lute.Md2VditorDOM(md) : lute.Md2VditorIRDOM(md));
    const toMd = dom => (mode === 'wysiwyg'
      ? lute.VditorDOM2Md(stripBlockPreviews(dom))
      : lute.VditorIRDOM2Md(stripBlockPreviews(dom)));

    // 1. Trailing blank lines created by pressing Enter at the end of the file (Screenshot 1)
    const baseDom = toDom('## 数据同步方法以及实验配置：\n\n按照任务所占的显存大小，在这三个大服务器上进行运行\n');
    const domWithTrailing = baseDom + '<p data-block="0"><br></p><p data-block="0"></p><p data-block="0">\n</p><p data-block="0">\u200b\n</p>';
    const savedTrailing = toMd(domWithTrailing);
    assert.equal(
      savedTrailing,
      '## 数据同步方法以及实验配置：\n\n按照任务所占的显存大小，在这三个大服务器上进行运行\n\n\n\n\n',
      `${mode}: 4 trailing empty paragraphs save as 4 trailing blank lines`,
    );
    const reopenedTrailing = toDom(savedTrailing);
    assert.equal((reopenedTrailing.match(emptyBlockRe) || []).length, 4, `${mode}: reopened has 4 empty paragraphs`);
    assert.equal(toMd(reopenedTrailing), savedTrailing, `${mode}: trailing blank lines round-trip idempotently`);

    // 2. Interior blank lines between paragraphs/lists and headings (Screenshot 2)
    const interiorMd = [
      '### L20服务器',
      '',
      '配置说明第一段',
      '',
      '',
      '### 4090D服务器',
      '',
      '* 节点一',
      '* 节点二',
      '',
      '',
      '',
      '### pro6000D服务器：',
      '',
    ].join('\n');
    const interiorDom = toDom(interiorMd);
    assert.equal((interiorDom.match(emptyBlockRe) || []).length, 3, `${mode}: 1 + 2 interior blank paragraphs`);
    assert.equal(toMd(interiorDom), interiorMd, `${mode}: interior blank lines round-trip identically`);

    // 3. Leading blank lines at top of document
    const leadingMd = '\n\n# 标题\n\n正文\n';
    const leadingDom = toDom(leadingMd);
    assert.equal((leadingDom.match(emptyBlockRe) || []).length, 2, `${mode}: 2 leading blank paragraphs`);
    assert.equal(toMd(leadingDom), leadingMd, `${mode}: leading blank lines round-trip identically`);

    // 4. Empty document vs multiple Enters in an empty document
    assert.equal(toMd('<p data-block="0"><br></p>'), '', `${mode}: single empty paragraph stays empty file`);
    const threeBlankMd = toMd('<p data-block="0"><br></p><p data-block="0"><br></p><p data-block="0"><br></p>');
    assert.equal(threeBlankMd, '\n\n', `${mode}: 3 empty lines save as 2 newlines`);
    assert.equal((toDom(threeBlankMd).match(emptyBlockRe) || []).length, 3, `${mode}: 3 empty lines reopen as 3 paragraphs`);
  }
});

test('preserves trailing newlines inside unsplit paragraphs and ignores blank lines inside literal blocks', () => {
  const lute = createConfiguredLute();

  // Unsplit <p> with trailing newlines (browser pre-wrap endSpace path) and Shift+Enter (\n + ZWSP)
  const unsplitMd = lute.VditorDOM2Md('<p data-block="0">第一段\n\n\n\n</p>');
  assert.equal(unsplitMd, '第一段\n\n\n\n');
  assert.equal((lute.Md2VditorDOM(unsplitMd).match(emptyBlockRe) || []).length, 3);

  const shiftEnterMd = lute.VditorDOM2Md('<p data-block="0">第一段\n\u200b\n\u200b</p>');
  assert.equal(shiftEnterMd, '第一段\n\n\n');
  assert.equal((lute.Md2VditorDOM(shiftEnterMd).match(emptyBlockRe) || []).length, 2);

  // Code blocks, math blocks, front matter, HTML comments, and IR tables must not gain extra blank paragraphs
  const complexMd = [
    '---',
    'title: demo',
    '',
    'author: test',
    '---',
    '',
    '```python',
    'x = 1',
    '',
    '',
    'y = 2',
    '```',
    '',
    '$$',
    'a = 1',
    '',
    '',
    'b = 2',
    '$$',
    '',
    '<!--',
    '',
    '',
    'comment',
    '-->',
    '',
    '| Col A | Col B |',
    '| --- | --- |',
    '| 1 | 2 |',
    '',
    '<span style="color:#ff0000">红字</span>测试',
    '',
  ].join('\n');

  for (const mode of ['wysiwyg', 'ir']) {
    const toDom = md => (mode === 'wysiwyg' ? lute.Md2VditorDOM(md) : lute.Md2VditorIRDOM(md));
    const toMd = dom => (mode === 'wysiwyg'
      ? lute.VditorDOM2Md(stripBlockPreviews(dom))
      : lute.VditorIRDOM2Md(stripBlockPreviews(dom)));

    const dom = toDom(complexMd);
    assert.equal((dom.match(emptyBlockRe) || []).length, 0, `${mode}: no spurious empty paragraphs from literal blocks`);
    assert.match(dom, /data-file-editor-color="color:#ff0000"/, `${mode}: inline colors still work alongside blankLines`);
    const saved = toMd(dom);
    const reopened = toDom(saved);
    assert.equal((reopened.match(emptyBlockRe) || []).length, 0, `${mode}: no blank-line drift on table/code reopen`);
    assert.equal(toMd(reopened), saved, `${mode}: complex Markdown is idempotent`);
  }

  // SpinVditorDOM and SpinVditorIRDOM preserve sibling empty paragraphs while keeping active <wbr> intact
  const spunW = lute.SpinVditorDOM('<p data-block="0">A</p><p data-block="0"><br></p><p data-block="0"><wbr><br></p>');
  assert.match(spunW, /<p data-block="0">A<\/p><p data-block="0"><br><\/p><p data-block="0"><wbr><\/p>/);
  const spunIR = lute.SpinVditorIRDOM('<p data-block="0"><br></p><p data-block="0"><wbr><br></p>');
  assert.match(spunIR, /<p data-block="0"><br><\/p><p data-block="0"><wbr><\/p>/);

  // HTML export preserves empty paragraphs as <p><br></p>
  const exportedHtml = lute.VditorDOM2HTML('<p data-block="0">A</p><p data-block="0"><br></p><p data-block="0">B</p>');
  assert.match(exportedHtml, /<p>A<\/p>\s*<p><br><\/p>\s*<p>B<\/p>/);
});
