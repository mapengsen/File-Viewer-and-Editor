import { resolveImageSrc, revokeObjectUrl } from '../../office-viewer/src/react/view/image/convertImage';

const { previewUrl, previewFormat } = document.body.dataset;
const images = document.querySelectorAll<HTMLImageElement>('#imagePreview, .thumbnail-image');
if (previewUrl && previewFormat) {
    void resolveImageSrc({ src: previewUrl, ext: previewFormat }).then(src => {
        images.forEach(image => { image.src = src; });
        window.addEventListener('pagehide', () => revokeObjectUrl(src), { once: true });
    }).catch(() => {
        images.forEach(image => { image.alt = 'Unable to decode the image'; });
    });
}
