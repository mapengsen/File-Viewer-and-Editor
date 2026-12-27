import { createHash } from 'node:crypto';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const project = join(dirname(fileURLToPath(import.meta.url)), '..');
const integrations = join(project, 'integrations');
const licenses = new Map();

async function addNotice(label, file) {
    const body = (await readFile(file, 'utf8')).trim();
    const hash = createHash('sha256').update(body).digest('hex');
    if (!licenses.has(hash)) licenses.set(hash, { labels: [], body });
    licenses.get(hash).labels.push(label);
}

for (const name of ['office-viewer', 'image-details']) {
    const dir = join(integrations, name);
    const lock = JSON.parse(await readFile(join(dir, 'package-lock.json'), 'utf8'));
    await addNotice(name, join(dir, 'LICENSE'));
    for (const [relativePath, info] of Object.entries(lock.packages)) {
        if (!relativePath || (info.dev && relativePath !== 'node_modules/node-unrar-js')) continue;
        const packageDir = join(dir, relativePath);
        const files = await readdir(packageDir, { withFileTypes: true }).catch(error => {
            if (error.code === 'ENOENT' && info.optional) return [];
            throw error;
        });
        const packageName = relativePath.split('node_modules/').at(-1);
        for (const file of files) {
            if (file.isFile() && /^(?:licen[cs]es?|copying|notice|unrarlicense)(?:\.[a-z0-9]+)?$/i.test(file.name)) {
                await addNotice(`${packageName}@${info.version}, ${file.name}`, join(packageDir, file.name));
            }
        }
    }
}

await addNotice('PDFium third-party licenses', join(integrations, 'office-viewer/node_modules/@hyzyla/pdfium/THIRD_PARTY_NOTICES.md'));

const assetLicenses = join(integrations, 'office-viewer', 'licenses');
for (const file of await readdir(assetLicenses, { withFileTypes: true })) {
    if (file.isFile()) await addNotice(file.name, join(assetLicenses, file.name));
}

const output = Array.from(licenses.values(), ({ labels, body }) =>
    [...new Set(labels)].join('\n') + '\n\n' + body).join('\n\n' + '='.repeat(72) + '\n\n');
await writeFile(join(integrations, 'third-party-notices.txt'), output + '\n');
