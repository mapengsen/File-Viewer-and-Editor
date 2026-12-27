import type * as vscode from 'vscode';
import * as path from 'path';
import sizeOf from 'image-size';
import ExifReader from 'exifreader';
import { formatFileSize, getColorInfo, calculateBitDepth, extractRelevantExifData } from './metadata';

export { sizeOf };
const NON_EXIF_EXTENSIONS = new Set(['.svg', '.ico', '.cur', '.bmp', '.gif']);

export function inspectImage(uri: vscode.Uri, stats: vscode.FileStat, bytes: Uint8Array) {
    const filePath = uri.fsPath;
    const buffer = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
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

        colorInfo: colorInfo,
        exif: exifData
    };
}
