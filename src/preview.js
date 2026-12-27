const { join } = require('node:path');

// Serialize background rendering so a group of restored PDFs cannot consume
// the extension host's event loop or allocate a decoder per tab.
function createRenderer() {
  let worker, active, idle, closed = false;
  const jobs = [];
  function next() {
    if (closed || active) return;
    clearTimeout(idle);
    if (!jobs.length) {
      idle = setTimeout(retire, 2000);
      idle.unref?.();
      return;
    }
    active = jobs.shift();
    if (!active.valid()) return finish();
    try {
      if (!worker) {
        const { Worker } = require('node:worker_threads');
        const current = worker = new Worker(join(__dirname, '../out/preview-worker.js'), {
          resourceLimits: { maxOldGenerationSizeMb: 224 },
          execArgv: [],
        });
        current.on('message', result => { if (worker === current) finish(result.frame); });
        const failed = () => { if (worker === current) { retire(); finish(); } };
        current.on('error', failed);
        current.on('exit', failed);
      }
      active.timeout = setTimeout(() => { retire(); finish(); }, 10000);
      const { ext, text, bytes } = active;
      // Keep the original for the full editor. Workers only see a copy.
      const data = bytes && bytes.byteLength !== bytes.buffer.byteLength ? Uint8Array.from(bytes) : bytes;
      worker.postMessage({ ext, text, bytes: data });
    } catch { retire(); finish(); }
  }
  function retire() {
    const old = worker;
    worker = undefined;
    if (old) void old.terminate();
  }
  function finish(frame) {
    if (!active) return;
    clearTimeout(active.timeout);
    active.resolve(frame);
    active = undefined;
    next();
  }
  return {
    render(input, valid) {
      if (closed) return Promise.resolve();
      return new Promise(resolve => { jobs.push({ ...input, valid, resolve }); next(); });
    },
    dispose() {
      closed = true;
      clearTimeout(idle);
      retire();
      finish();
      for (const job of jobs.splice(0)) job.resolve();
    }
  };
}

// The worker emits only inert markup with escaped text, or an image data URL.
// Put it before the app so there is content while the real editor initializes.
function withFirstFrame(page, frame) {
  const content = frame?.html || (frame?.src ? '<img alt="" src="' + frame.src + '">' : '');
  if (!content) return page;
  const css = `<style>
#fve-first-frame{position:fixed;inset:0;overflow:hidden;z-index:2147483646;box-sizing:border-box;
  background:var(--vscode-editor-background,#fff);color:var(--vscode-editor-foreground,#20232a);
  padding:22px 5%;pointer-events:none;font:16px/1.6 var(--vscode-font-family,sans-serif);
  animation:fve-fallback 0s 6s forwards}
#fve-first-frame p{margin:.55em 0}
#fve-first-frame table{border-collapse:collapse;font-size:14px;min-width:100%}
#fve-first-frame td{padding:4px 10px;border:1px solid var(--vscode-panel-border,#bbb);white-space:nowrap}
#fve-first-frame tr:first-child{background:var(--vscode-textCodeBlock-background,#8882);font-weight:600}
#fve-first-frame pre{white-space:pre-wrap;font:14px/1.6 var(--vscode-editor-font-family,monospace)}
#fve-first-frame blockquote{border-left:3px solid var(--vscode-textBlockQuote-border,#999);padding-left:12px}
#fve-first-frame img{max-width:100%;max-height:100%;display:block;margin:auto;object-fit:contain}
#fve-first-frame img:only-child{width:100%;height:100%}
@keyframes fve-fallback{to{visibility:hidden}}
</style>`;
  return page.replace('</head>', () => css + '</head>').replace(/<body\b[^>]*>/i,
    body => body + '<div id="fve-first-frame" inert aria-hidden="true">' + content + '</div>');
}

module.exports = { createRenderer, withFirstFrame };
