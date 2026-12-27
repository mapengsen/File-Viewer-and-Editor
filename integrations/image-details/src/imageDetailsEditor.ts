/**
 * Image Details Editor Provider
 * Main entry point for the custom image editor
 * 
 * Refactored: 2025-11-25
 * Architecture: Modular design with separation of concerns
 */

import * as vscode from 'vscode';
import * as path from 'path';
import { watchFile, readPreviewFile } from '../../../src/file-refresh.js';
import { createHash, randomUUID } from 'node:crypto';
import sizeOf from 'image-size';
import ExifReader from 'exifreader';
import { bindShortcutSettings } from '../../../src/shortcut-settings.js';

// Import types
import { Translations, DisplayMode, SectionStates } from './types';

// Import i18n
import { getTranslations } from './i18n/translations';

// Import utility functions
import { formatFileSize, getColorInfo, calculateBitDepth, extractRelevantExifData } from './utils/metadata';

const NON_EXIF_EXTENSIONS = new Set(['.svg', '.ico', '.cur', '.bmp', '.gif']);

// Import HTML template generators
import { getErrorHtml, getHtmlForWebview } from './templates/htmlGenerators';

export class ImageDetailsEditorProvider implements vscode.CustomReadonlyEditorProvider {
    private static readonly viewType = 'fileEditor.imageDetails.viewer';
    private static readonly stateKey = 'fileEditor.imageDetails.sectionStates';
    private static readonly displayModeKey = 'fileEditor.imageDetails.displayMode';

    constructor(private readonly context: vscode.ExtensionContext) {}

    /**
     * Get translations for current VS Code locale
     * Migrated to use centralized i18n module
     */
    private getTranslations(): Translations {
        return getTranslations(vscode.env.language);
    }

    private getSectionStates(): SectionStates {
        const rememberStates = vscode.workspace.getConfiguration('fileEditor.imageDetails').get<boolean>('rememberSectionStates', true);
        
        if (rememberStates) {
            const saved = this.context.globalState.get<{ [key: string]: boolean }>(ImageDetailsEditorProvider.stateKey);
            if (saved) {
                return saved;
            }
        }
        
        // Use default configuration from VS Code settings
        const defaultStates = vscode.workspace.getConfiguration('fileEditor.imageDetails').get<{ [key: string]: boolean }>('defaultSectionStates', {
            'basic-info': true,
            'color-info': false,
            'exif-data': false
        });
        
        // Convert camelCase to kebab-case for consistency
        return {
            'basic-info': defaultStates['basicInfo'] !== undefined ? defaultStates['basicInfo'] : true,
            'color-info': defaultStates['colorInfo'] !== undefined ? defaultStates['colorInfo'] : false,
            'exif-data': defaultStates['exifData'] !== undefined ? defaultStates['exifData'] : false
        };
    }

    private saveSectionState(sectionId: string, isExpanded: boolean): void {
        const rememberStates = vscode.workspace.getConfiguration('fileEditor.imageDetails').get<boolean>('rememberSectionStates', true);
        
        if (rememberStates) {
            const currentStates = this.getSectionStates();
            currentStates[sectionId] = isExpanded;
            this.context.globalState.update(ImageDetailsEditorProvider.stateKey, currentStates);
        }
    }

    private getDisplayMode(): DisplayMode {
        // First check user's saved preference
        const saved = this.context.globalState.get<DisplayMode>(ImageDetailsEditorProvider.displayModeKey);
        if (saved) {
            return saved;
        }
        
        // Fall back to configuration setting
        return vscode.workspace.getConfiguration('fileEditor.imageDetails').get<DisplayMode>('defaultDisplayMode', 'accordion');
    }

    private setDisplayMode(mode: DisplayMode): void {
        this.context.globalState.update(ImageDetailsEditorProvider.displayModeKey, mode);
    }

    async openCustomDocument(
        uri: vscode.Uri,
        openContext: vscode.CustomDocumentOpenContext,
        token: vscode.CancellationToken
    ): Promise<vscode.CustomDocument> {
        return {
            uri,
            dispose: () => {}
        };
    }

    async resolveCustomEditor(
        document: vscode.CustomDocument,
        webviewPanel: vscode.WebviewPanel,
        token: vscode.CancellationToken
    ): Promise<void> {
        try {
            const { webview } = webviewPanel;
            const assetRoot = this.context.extensionUri;
            const shortcutRoot = vscode.Uri.joinPath(assetRoot, '..', 'office-viewer', 'resource');
            const shortcuts = webview.asWebviewUri(vscode.Uri.joinPath(shortcutRoot, 'shortcuts.mjs'));
            bindShortcutSettings(webviewPanel, document.uri);
            webview.options = {
                enableScripts: true,
                localResourceRoots: [vscode.Uri.joinPath(document.uri, '..'), assetRoot, shortcutRoot],
            };

            let metadata: any;
            let writing = false;
            const converter = /\.(?:heic|heif|tiff?)$/i.test(document.uri.path)
                ? webview.asWebviewUri(vscode.Uri.joinPath(assetRoot, 'dist', 'preview.js'))
                : undefined;
            const render = () => {
                webview.html = getHtmlForWebview(
                    webview, document.uri, metadata, this.getTranslations(),
                    this.getSectionStates(), this.getDisplayMode(), shortcuts, converter,
                );
            };
            const refreshImage = watchFile(webviewPanel, document.uri, async (current: () => boolean, manual: boolean) => {
                if (writing || !metadata) return false;
                const next = await this.getImageMetadata(document.uri);
                if (manual && !next.fileSizeBytes) throw new Error(this.getTranslations().refreshImageError);
                if (!current() || writing || !next.fileSizeBytes) return false;
                if (manual || next.revision !== metadata.revision) {
                    if (manual) next.previewRevision = Date.now();
                    metadata = next;
                    render();
                }
            });
            metadata = await this.getImageMetadata(document.uri);
            render();

            // Handle messages from the webview
            const subscription = webviewPanel.webview.onDidReceiveMessage(
                async (message: any) => {
                    if (!message || typeof message.command !== 'string' || writing) return;
                    switch (message.command) {
                        case 'copy':
                            if (typeof message.text === 'string') await vscode.env.clipboard.writeText(message.text);
                            // Visual feedback is handled in the webview
                            break;
                        case 'copyFilePath': {
                            const filePath = document.uri.fsPath;
                            try {
                                await vscode.env.clipboard.writeText(filePath);
                                if (message.silent !== true) {
                                    void webview.postMessage({ command: 'filePathCopied', filePath });
                                }
                            } catch {
                                void vscode.window.showErrorMessage(this.getTranslations().copyPathError);
                            }
                            break;
                        }
                        case 'refreshImage':
                            await refreshImage();
                            break;
                        case 'toggleSection':
                            this.saveSectionState(message.sectionId, message.isExpanded);
                            break;
                        case 'setDisplayMode':
                            this.setDisplayMode(message.mode);
                            // Refresh the webview with new mode
                            render();
                            break;
                        case 'removeExif':
                            writing = true;
                            try {
                                // Show confirmation dialog
                                const confirmed = await vscode.window.showWarningMessage(
                                    this.getTranslations().removeExifConfirm,
                                    { modal: true },
                                    'Yes',
                                    'No'
                                );
                                
                                if (confirmed !== 'Yes') {
                                    // User cancelled - send message to reset button
                                    webviewPanel.webview.postMessage({
                                        command: 'resetRemoveExifButton'
                                    });
                                    return;
                                }
                                
                                await this.removeExifData(document.uri);
                                vscode.window.showInformationMessage(this.getTranslations().removeExifSuccess);
                                // Reload metadata and refresh webview
                                metadata = await this.getImageMetadata(document.uri);
                                render();
                            } catch (error) {
                                const errorMsg = error instanceof Error ? error.message : String(error);
                                vscode.window.showErrorMessage(`${this.getTranslations().removeExifError}: ${errorMsg}`);
                                // Send message to reset button state
                                webviewPanel.webview.postMessage({
                                    command: 'resetRemoveExifButton'
                                });
                            } finally {
                                writing = false;
                            }
                            break;
                        case 'viewJsonMetadata':
                            // Send metadata as JSON to webview
                            webviewPanel.webview.postMessage({
                                command: 'showJsonModal',
                                metadata: metadata
                            });
                            break;
                        case 'resizeImage':
                            // Send current image dimensions to webview for modal
                            webviewPanel.webview.postMessage({
                                command: 'showResizeModal',
                                width: metadata.width || 0,
                                height: metadata.height || 0,
                                filePath: document.uri.fsPath
                            });
                            break;
                        case 'applyResize':
                            writing = true;
                            try {
                                const { width, height, quality, webp } = message;
                                
                                // Validate dimensions
                                if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0 || width * height > 50_000_000) {
                                    vscode.window.showErrorMessage(this.getTranslations().invalidDimensions);
                                    webviewPanel.webview.postMessage({ command: 'resetResizeButton' });
                                    return;
                                }
                                
                                // Show confirmation
                                const confirmed = await vscode.window.showWarningMessage(
                                    this.getTranslations().resizeConfirm,
                                    { modal: true },
                                    'Yes',
                                    'No'
                                );
                                
                                if (confirmed !== 'Yes') {
                                    webviewPanel.webview.postMessage({ command: 'resetResizeButton' });
                                    return;
                                }
                                
                                await this.resizeImage(document.uri, width, height, Number.isInteger(quality) ? Math.max(0, Math.min(100, quality)) : 80, webp);
                                vscode.window.showInformationMessage(this.getTranslations().resizeSuccess);
                                
                                // Reload metadata and refresh webview
                                metadata = await this.getImageMetadata(document.uri);
                                render();
                            } catch (error) {
                                const errorMsg = error instanceof Error ? error.message : String(error);
                                vscode.window.showErrorMessage(`${this.getTranslations().resizeError}: ${errorMsg}`);
                                webviewPanel.webview.postMessage({ command: 'resetResizeButton' });
                            } finally {
                                writing = false;
                            }
                            break;
                    }
                }
            );
            webviewPanel.onDidDispose(() => subscription.dispose());
        } catch (error) {
            // Log error and show error message in webview
            console.error('Error loading image details:', error);
            webviewPanel.webview.html = getErrorHtml(error);
        }
    }
    
    private async getImageMetadata(uri: vscode.Uri): Promise<any> {
        try {
            const filePath = uri.fsPath;
            const [stats, bytes] = await Promise.all([vscode.workspace.fs.stat(uri), readPreviewFile(uri)]);
            const buffer = Buffer.from(bytes);
            
            let dimensions = { width: 'Unknown', height: 'Unknown', type: 'Unknown' };
            let colorInfo: any = {};
            
            try {
                const size = sizeOf(buffer);
                dimensions = {
                    width: size.width?.toString() || 'Unknown',
                    height: size.height?.toString() || 'Unknown',
                    type: size.type || 'Unknown'
                };
                
                // Get color information
                if (size.type) {
                    colorInfo = getColorInfo(size);
                }
            } catch (error) {
                // Silently handle error, return unknown dimensions
            }

            // Extract EXIF data (skip formats that do not carry EXIF blocks)
            const extLower = path.extname(filePath).toLowerCase();
            let exifData: any = null;
            if (!NON_EXIF_EXTENSIONS.has(extLower)) {
                try {
                    const tags = ExifReader.load(buffer);
                    exifData = extractRelevantExifData(tags);
                    
                    // Add DPI from EXIF to colorInfo if available
                    if (exifData && exifData.dpi) {
                        colorInfo.dpi = exifData.dpi;
                        colorInfo.dpiX = exifData.xResolution;
                        colorInfo.dpiY = exifData.yResolution;
                        colorInfo.dpiUnit = exifData.dpiUnit;
                    }
                    
                    // Enhance color depth with EXIF data
                    if (exifData && (exifData.bitsPerSample || exifData.samplesPerPixel)) {
                        colorInfo.colorDepth = calculateBitDepth(exifData.bitsPerSample, exifData.samplesPerPixel, colorInfo.colorDepth);
                    }
                } catch (error) {
                    // EXIF data not available or error reading it
                    // Silently handle - this is expected for images without EXIF data
                }
            }

            return {
                path: filePath,
                fileName: path.basename(filePath),
                fileSize: formatFileSize(stats.size),
                fileSizeBytes: stats.size,
                width: dimensions.width,
                height: dimensions.height,
                format: dimensions.type,
                extension: path.extname(filePath),
                created: stats.ctime ? new Date(stats.ctime).toLocaleString() : 'Unknown',
                modified: new Date(stats.mtime).toLocaleString(),
                revision: stats.mtime + '-' + createHash('sha256').update(bytes).digest('hex'),
                colorInfo: colorInfo,
                exif: exifData
            };
        } catch (error) {
            // Return minimal metadata if file cannot be read
            return {
                revision: 0,
                path: uri.fsPath,
                fileName: path.basename(uri.fsPath),
                fileSize: 'Unknown',
                fileSizeBytes: 0,
                width: 'Unknown',
                height: 'Unknown',
                format: 'Unknown',
                extension: path.extname(uri.fsPath),
                created: 'Unknown',
                modified: 'Unknown',
                colorInfo: {},
                exif: null
            };
        }
    }

    private async removeExifData(uri: vscode.Uri): Promise<void> {
        const ext = path.extname(uri.fsPath).toLowerCase();
        const original = Buffer.from(await vscode.workspace.fs.readFile(uri));
        if (!/^\.(?:jpe?g|pjpeg|pjp|png)$/.test(ext)) {
            throw new Error('EXIF removal is available for JPEG and PNG.');
        }
        const clean = ext === '.png' ? this.stripPngMetadata(original) : this.stripJpegExif(original);
        await this.replaceWithBackup(uri, original, clean, '_backup');
    }

    private stripJpegExif(buffer: Buffer): Buffer {
        const SOI = 0xFFD8; // Start of Image
        const APP1 = 0xFFE1; // APP1 marker (EXIF)
        const SOS = 0xFFDA; // Start of Scan
        
        const result: number[] = [];
        let i = 0;
        
        // Copy SOI marker
        if (buffer.readUInt16BE(i) !== SOI) {
            throw new Error('Not a valid JPEG file');
        }
        result.push(0xFF, 0xD8);
        i += 2;
        
        // Process markers
        while (i < buffer.length) {
            if (buffer[i] !== 0xFF) {
                break;
            }
            
            const marker = buffer.readUInt16BE(i);
            
            // If we hit Start of Scan, copy rest of file
            if (marker === SOS) {
                while (i < buffer.length) {
                    result.push(buffer[i++]);
                }
                break;
            }
            
            // Skip EXIF/metadata markers (APP0-APP15)
            if (marker >= 0xFFE0 && marker <= 0xFFEF) {
                const length = buffer.readUInt16BE(i + 2);
                // Skip this marker only if it contains EXIF data
                const markerData = buffer.slice(i + 4, i + 4 + Math.min(4, length - 2));
                if (markerData.toString() === 'Exif' || marker === APP1) {
                    i += 2 + length;
                    continue;
                }
            }
            
            // Copy other markers
            const length = buffer.readUInt16BE(i + 2);
            for (let j = 0; j < length + 2; j++) {
                result.push(buffer[i++]);
            }
        }
        
        return Buffer.from(result);
    }

    private stripPngMetadata(buffer: Buffer): Buffer {
        const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
        const result: number[] = [];
        
        // Verify PNG signature
        if (!buffer.slice(0, 8).equals(PNG_SIGNATURE)) {
            throw new Error('Not a valid PNG file');
        }
        
        // Copy signature
        for (let i = 0; i < 8; i++) {
            result.push(buffer[i]);
        }
        
        let i = 8;
        while (i < buffer.length) {
            const length = buffer.readUInt32BE(i);
            const type = buffer.slice(i + 4, i + 8).toString();
            
            // Skip metadata chunks but keep critical chunks
            const skipChunks = ['tEXt', 'zTXt', 'iTXt', 'eXIf', 'tIME'];
            
            if (skipChunks.includes(type)) {
                // Skip this chunk
                i += 12 + length; // length + type + data + CRC
                continue;
            }
            
            // Copy this chunk (length + type + data + CRC)
            const chunkSize = 12 + length;
            for (let j = 0; j < chunkSize && i + j < buffer.length; j++) {
                result.push(buffer[i + j]);
            }
            
            i += chunkSize;
            
            // Stop at IEND
            if (type === 'IEND') {
                break;
            }
        }
        
        return Buffer.from(result);
    }

    private async resizeImage(uri: vscode.Uri, width: number, height: number, quality: number, webp?: string): Promise<void> {
        const ext = path.extname(uri.fsPath).toLowerCase();
        const original = Buffer.from(await vscode.workspace.fs.readFile(uri));
        let resized: Buffer;
        if (ext === '.webp') {
            resized = Buffer.from(typeof webp === 'string' ? webp : '', 'base64');
            const info = resized.length > 12 ? sizeOf(resized) : undefined;
            if (info?.type !== 'webp' || info.width !== width || info.height !== height) {
                throw new Error('The image could not be encoded as WebP.');
            }
        } else if (/^\.(?:jpe?g|pjpeg|pjp|png)$/.test(ext)) {
            const resizeChunkId = './imageResize.js';
            const { resizeImageSafe } = require(resizeChunkId) as typeof import('./utils/imageResize');
            resized = await resizeImageSafe(original, width, height, ext === '.png' ? 'png' : 'jpeg', quality);
        } else {
            throw new Error('Resizing is available for JPEG, PNG and WebP.');
        }
        await this.replaceWithBackup(uri, original, resized, '-original');
    }

    private async replaceWithBackup(uri: vscode.Uri, original: Buffer, replacement: Buffer, suffix: string): Promise<void> {
        const ext = path.posix.extname(uri.path);
        const name = path.posix.basename(uri.path, ext);
        const folder = vscode.Uri.joinPath(uri, '..');
        const fs = vscode.workspace.fs;
        let backup = vscode.Uri.joinPath(folder, name + suffix + ext);
        try {
            await fs.copy(uri, backup, { overwrite: false });
        } catch (error) {
            if (!(error instanceof vscode.FileSystemError) || error.code !== 'FileExists') throw error;
            backup = vscode.Uri.joinPath(folder, name + suffix + '-' + randomUUID() + ext);
            await fs.copy(uri, backup, { overwrite: false });
        }

        const temp = vscode.Uri.joinPath(folder, '.' + randomUUID() + '.tmp');
        try {
            await fs.writeFile(temp, replacement);
            const current = Buffer.from(await fs.readFile(uri));
            if (!current.equals(original)) throw new Error('The image changed while it was being edited. Reopen it and try again.');
            await fs.rename(temp, uri, { overwrite: true });
        } catch (error) {
            await fs.delete(temp).then(undefined, () => {});
            throw error;
        }
        void vscode.window.showInformationMessage('Backup saved as ' + path.posix.basename(backup.path));
    }
}
