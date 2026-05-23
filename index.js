'use strict';

const { execFile } = require('child_process');
const path = require('path');
const fs = require('fs');

const SCRIPT_PATH = path.join(__dirname, 'bin', 'scan.ps1');

// ── Error Architecture ────────────────────────────────────────────────────────

class ScanError extends Error {
    constructor(message, code) {
        super(message);
        this.name = 'ScanError';
        // code is the stable programmatic contract — consumers branch on this,
        // never on the human-readable message.
        Object.defineProperty(this, 'code', {
            value: code,
            writable: false,
            enumerable: true,
            configurable: false,
        });
        if (Error.captureStackTrace) {
            Error.captureStackTrace(this, ScanError);
        }
    }
}

// Frozen catalogue of every code this library can emit.
// Import and switch on these — never hardcode the strings.
ScanError.CODES = Object.freeze({
    INVALID_ARGUMENT: 'INVALID_ARGUMENT', // caller passed bad options
    SCAN_CANCELED:    'SCAN_CANCELED',    // user dismissed the scanner dialog
    SCAN_FAILED:      'SCAN_FAILED',      // hardware / driver acquisition error
    COMPRESS_FAILED:  'COMPRESS_FAILED',  // post-scan compression step failed
});

// ── Helpers ──────────────────────────────────────────────────────────────────

function parseMaxSize(maxSize) {
    const match = String(maxSize).trim().toLowerCase().match(/^(\d+(?:\.\d+)?)\s*(b|kb|mb|gb)?$/);
    if (!match) {
        throw new ScanError(
            `"${maxSize}" is not a valid size. Use a value like "2mb" or "500kb".`,
            ScanError.CODES.INVALID_ARGUMENT
        );
    }
    const multipliers = { b: 1, kb: 1024, mb: 1024 ** 2, gb: 1024 ** 3 };
    return Math.floor(parseFloat(match[1]) * (multipliers[match[2] || 'b']));
}

// ── Public API ───────────────────────────────────────────────────────────────

/**
 * Launches the native scanner dialog and saves the result to outputPath.
 *
 * @param   {object} options
 * @param   {string} options.outputPath  Absolute or relative destination path.
 * @returns {Promise<string>}            Resolves with the absolute output path.
 * @throws  {ScanError}                  code: INVALID_ARGUMENT | SCAN_CANCELED | SCAN_FAILED
 */
function scan(options = {}) {
    const { outputPath } = options;

    if (!outputPath || typeof outputPath !== 'string') {
        return Promise.reject(new ScanError(
            'outputPath is required and must be a non-empty string.',
            ScanError.CODES.INVALID_ARGUMENT
        ));
    }

    const absPath = path.resolve(outputPath);
    fs.mkdirSync(path.dirname(absPath), { recursive: true });

    return new Promise((resolve, reject) => {
        const args = [
            '-NoProfile',
            '-NonInteractive',
            '-ExecutionPolicy', 'Bypass',
            '-File', SCRIPT_PATH,
            '-outputPath', absPath,
        ];

        // windowsHide: false lets the WIA dialog surface on the active desktop.
        execFile('powershell.exe', args, { windowsHide: false }, (err, _stdout, stderr) => {
            if (!err) return resolve(absPath);

            const detail = (stderr || '').trim();

            if (detail.includes('JOB_CANCELED')) {
                return reject(new ScanError(
                    'The scan was canceled before an image was acquired.',
                    ScanError.CODES.SCAN_CANCELED
                ));
            }

            // SCAN_ERROR / SAVE_FAILED / ENCODE_FAILED are all internal hardware
            // or driver failures. Translate to SCAN_FAILED without leaking any
            // WIA, COM, or OS-specific strings to the caller.
            reject(new ScanError(
                'The scanner failed to acquire an image. Ensure the device is connected, powered on, and not in use by another application.',
                ScanError.CODES.SCAN_FAILED
            ));
        });
    });
}

/**
 * Scans a document and compresses the JPEG until it fits within maxSize.
 * Uses binary search over the JPEG quality matrix to find the highest quality
 * that still satisfies the constraint.
 *
 * @param   {object} options
 * @param   {string} options.outputPath  Destination file path.
 * @param   {string} options.maxSize     Size ceiling e.g. "2mb" or "500kb".
 * @returns {Promise<string>}            Resolves with the absolute output path.
 * @throws  {ScanError}                  code: INVALID_ARGUMENT | SCAN_CANCELED | SCAN_FAILED | COMPRESS_FAILED
 */
async function scanAndCompress(options = {}) {
    const { outputPath, maxSize } = options;

    if (!outputPath || typeof outputPath !== 'string') {
        throw new ScanError(
            'outputPath is required and must be a non-empty string.',
            ScanError.CODES.INVALID_ARGUMENT
        );
    }
    if (maxSize == null) {
        throw new ScanError(
            'maxSize is required. Use a value like "2mb" or "500kb".',
            ScanError.CODES.INVALID_ARGUMENT
        );
    }

    const limitBytes = parseMaxSize(maxSize);
    const absPath = path.resolve(outputPath);
    const tmpPath = absPath + '.tmp.jpg';

    // scan() rejects with ScanError — let it propagate as-is.
    await scan({ outputPath: tmpPath });

    const { size } = fs.statSync(tmpPath);
    if (size <= limitBytes) {
        fs.renameSync(tmpPath, absPath);
        return absPath;
    }

    // Read into a buffer before passing to sharp so no file handle stays open
    // on Windows (prevents EPERM when unlinking the temp file).
    let rawBuffer;
    try {
        rawBuffer = fs.readFileSync(tmpPath);
        fs.unlinkSync(tmpPath);
    } catch {
        throw new ScanError(
            'Failed to read the scanned image for compression.',
            ScanError.CODES.COMPRESS_FAILED
        );
    }

    const sharp = require('sharp');
    let lo = 1, hi = 80, bestBuffer = null;

    try {
        while (lo <= hi) {
            const mid = Math.floor((lo + hi) / 2);
            const buf = await sharp(rawBuffer).jpeg({ quality: mid }).toBuffer();
            if (buf.length <= limitBytes) {
                bestBuffer = buf;
                lo = mid + 1;
            } else {
                hi = mid - 1;
            }
        }

        if (!bestBuffer) {
            bestBuffer = await sharp(rawBuffer).jpeg({ quality: 1 }).toBuffer();
        }
    } catch {
        throw new ScanError(
            'Image compression failed. The scanned file may be corrupt or in an unsupported format.',
            ScanError.CODES.COMPRESS_FAILED
        );
    }

    fs.writeFileSync(absPath, bestBuffer);
    return absPath;
}

module.exports = { scan, scanAndCompress, ScanError };
