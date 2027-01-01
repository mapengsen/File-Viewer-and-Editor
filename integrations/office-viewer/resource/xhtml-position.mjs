import { positionStore, rememberScroll } from './view-position.mjs';

const frame = document.getElementById('preview-document');
const store = positionStore(document.body.dataset.lineMarksFile, 'xhtml');
let detach;
function attach() {
    detach?.();
    const root = frame.contentDocument?.scrollingElement;
    if (root) detach = rememberScroll(root, store);
}
frame.addEventListener('load', attach);
if (frame.contentDocument?.readyState === 'complete') attach();
