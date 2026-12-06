const renderSource = 'data-file-editor-render-srcset';

export function hasOwnImageSourceSet(image) {
    return image.hasAttribute('srcset') && image.getAttribute('srcset') !== image.getAttribute(renderSource);
}

export function setImageRenderSource(image, url) {
    if (image.getAttribute('srcset') === url) return;
    image.setAttribute(renderSource, url);
    image.setAttribute('srcset', url);
}

export function clearImageRenderSource(image) {
    if (!image.hasAttribute(renderSource)) return;
    if (!hasOwnImageSourceSet(image)) image.removeAttribute('srcset');
    image.removeAttribute(renderSource);
}

export function stripImageRenderSources(root) {
    root.querySelectorAll(`img[${renderSource}]`).forEach(clearImageRenderSource);
}
