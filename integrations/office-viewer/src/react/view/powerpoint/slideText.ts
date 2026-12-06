import JSZip from 'jszip';

const drawings = [
    'http://schemas.openxmlformats.org/drawingml/2006/main',
    'http://purl.oclc.org/ooxml/drawingml/main',
];

export async function readSlideText(buffer: ArrayBuffer): Promise<string[][]> {
    const zip = await JSZip.loadAsync(buffer);
    const parser = new DOMParser();
    const readXml = async (path: string) => {
        const source = await zip.file(path)?.async('string');
        if (!source) throw new Error('A presentation part is missing');
        return parser.parseFromString(source, 'text/xml');
    };
    const pathFor = (target: string, part = '') => {
        const url = new URL(target, 'https://archive.invalid/' + part);
        if (url.origin !== 'https://archive.invalid') throw new Error('Invalid presentation part');
        return decodeURIComponent(url.pathname.slice(1));
    };
    const root = await readXml('_rels/.rels');
    const officeDocument = Array.from(root.getElementsByTagNameNS('*', 'Relationship'))
        .find(node => node.getAttribute('Type')?.endsWith('/officeDocument'));
    const part = pathFor(officeDocument?.getAttribute('Target') || 'ppt/presentation.xml');
    const slash = part.lastIndexOf('/') + 1;
    const [presentation, rels] = await Promise.all([
        readXml(part),
        readXml(part.slice(0, slash) + '_rels/' + part.slice(slash) + '.rels'),
    ]);
    const targets = new Map(Array.from(rels.getElementsByTagNameNS('*', 'Relationship'))
        .filter(node => node.getAttribute('Type')?.endsWith('/slide') && node.getAttribute('TargetMode') !== 'External')
        .map(node => [node.getAttribute('Id'), node.getAttribute('Target')]));
    const slides = presentation.getElementsByTagNameNS('*', 'sldIdLst')[0]?.children ?? [];
    return Promise.all(Array.from(slides, async node => {
        const id = Array.from(node.attributes).find(attr => attr.localName === 'id' && attr.namespaceURI)?.value;
        const target = targets.get(id);
        if (!target) return [];
        const slide = await readXml(pathFor(target, part));
        return Array.from(slide.getElementsByTagNameNS('*', 'p'))
            .filter(paragraph => drawings.includes(paragraph.namespaceURI))
            .map(paragraph => Array.from(paragraph.getElementsByTagNameNS(paragraph.namespaceURI, 't'))
                .map(text => text.textContent ?? '').join('').toLowerCase());
    }));
}
