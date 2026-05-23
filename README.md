# scanos

A production-grade Node.js library for triggering hardware document scans and compressing the output on Windows. Built on the native **Windows Image Acquisition (WIA)** subsystem via PowerShell, with a clean Promise-based API and structured error handling.

---

## Contents

- [Requirements](#requirements)
- [Installation](#installation)
- [Quick Start](#quick-start)
- [API Reference](#api-reference)
  - [scan(options)](#scanoptions)
  - [scanAndCompress(options)](#scanandcompressoptions)
  - [ScanError](#scanerror)
- [Error Handling](#error-handling)
- [Known Limitation — Dialog Opens in Background](#known-limitation--dialog-opens-in-background)
- [How It Works](#how-it-works)
- [License](#license)

---

## Requirements

| Requirement | Detail |
|---|---|
| **OS** | Windows 10 / 11 only (WIA is a Windows-exclusive subsystem) |
| **Node.js** | v14 or later |
| **PowerShell** | Built-in on all supported Windows versions |
| **Scanner** | Any WIA-compatible device (most USB/network scanners ship with a WIA driver) |

> **This library does not work on macOS or Linux.** It depends on `WIA.CommonDialog`, a Windows COM object.

---

## Installation

```bash
npm install scanos
```

The only runtime dependency is [sharp](https://sharp.pixelplumbing.com/), which is pulled in automatically and used only when `scanAndCompress` is called.

---

## Quick Start

```js
const { scan, scanAndCompress, ScanError } = require('scanos');

// Basic scan — saves the raw JPEG from the scanner
scan({ outputPath: './scans/document.jpg' })
  .then(filePath => console.log('Saved to', filePath))
  .catch(err => console.error(err.code, err.message));

// Scan + compress — guarantees the output is under a target file size
scanAndCompress({ outputPath: './scans/document.jpg', maxSize: '500kb' })
  .then(filePath => console.log('Compressed file at', filePath))
  .catch(err => console.error(err.code, err.message));
```

---

## API Reference

### `scan(options)`

Launches the native WIA scanner dialog and saves the acquired image as a JPEG.

```js
const filePath = await scan({ outputPath: './output/scan.jpg' });
```

**Parameters**

| Option | Type | Required | Description |
|---|---|---|---|
| `outputPath` | `string` | Yes | Destination path for the JPEG file. Relative paths are resolved from `process.cwd()`. Parent directories are created automatically. |

**Returns**

`Promise<string>` — resolves with the absolute path to the saved file.

**Throws**

`ScanError` — see [Error Handling](#error-handling).

---

### `scanAndCompress(options)`

Scans a document and then compresses the resulting JPEG using a binary search over the JPEG quality scale until the file fits within `maxSize`. This finds the highest possible quality that still satisfies the size constraint.

```js
const filePath = await scanAndCompress({
  outputPath: './output/scan.jpg',
  maxSize: '2mb',
});
```

**Parameters**

| Option | Type | Required | Description |
|---|---|---|---|
| `outputPath` | `string` | Yes | Destination path for the final JPEG. Parent directories are created automatically. |
| `maxSize` | `string` | Yes | Maximum allowed file size. Accepts human-readable strings: `"500kb"`, `"2mb"`, `"1.5mb"`, `"300b"`, `"1gb"`. Case-insensitive. |

**Returns**

`Promise<string>` — resolves with the absolute path to the saved, compressed file.

**Throws**

`ScanError` — see [Error Handling](#error-handling).

**Compression behaviour**

- If the raw scan is already within the size limit, no compression is applied and the file is saved as-is.
- If compression is required, a binary search over quality values `1–80` is performed to find the maximum quality that still fits.
- If even quality `1` exceeds the target, it is saved at quality `1` as a best-effort result.
- A temporary file (`<outputPath>.tmp.jpg`) is created during the process and cleaned up automatically.

---

### `ScanError`

All errors thrown by this library are instances of `ScanError`, which extends the native `Error` class.

```js
const { ScanError } = require('scanos');

try {
  await scan({ outputPath: './out.jpg' });
} catch (err) {
  if (err instanceof ScanError) {
    console.log(err.name);    // 'ScanError'
    console.log(err.code);    // one of ScanError.CODES.*
    console.log(err.message); // human-readable description
  }
}
```

**`ScanError.CODES`**

A frozen object of all error codes the library can emit. Always branch on these constants — never on the message string, which may change.

| Code | Constant | Cause |
|---|---|---|
| `'INVALID_ARGUMENT'` | `ScanError.CODES.INVALID_ARGUMENT` | A required option is missing or has an invalid value |
| `'SCAN_CANCELED'` | `ScanError.CODES.SCAN_CANCELED` | The user dismissed the scanner dialog without scanning |
| `'SCAN_FAILED'` | `ScanError.CODES.SCAN_FAILED` | Hardware or driver error during image acquisition |
| `'COMPRESS_FAILED'` | `ScanError.CODES.COMPRESS_FAILED` | Post-scan compression step failed (e.g. corrupt image) |

The `code` property is non-writable and non-configurable — it is the stable programmatic contract.

---

## Error Handling

A complete pattern for handling every code the library emits:

```js
const { scan, ScanError } = require('scanos');

async function performScan() {
  try {
    const filePath = await scan({ outputPath: './output/scan.jpg' });
    console.log('Scan saved to', filePath);
  } catch (err) {
    if (!(err instanceof ScanError)) throw err; // re-throw unexpected errors

    switch (err.code) {
      case ScanError.CODES.INVALID_ARGUMENT:
        console.error('Bad options passed to scan():', err.message);
        break;

      case ScanError.CODES.SCAN_CANCELED:
        // User closed the dialog — not an application error, handle gracefully
        console.log('Scan was canceled by the user.');
        break;

      case ScanError.CODES.SCAN_FAILED:
        console.error('Scanner hardware error:', err.message);
        // Prompt the user to check their device and try again
        break;

      case ScanError.CODES.COMPRESS_FAILED:
        console.error('Compression failed:', err.message);
        break;

      default:
        // Future-proofing: a code was added to the library that this
        // version of your handler doesn't know about yet
        console.error('Unhandled ScanError:', err.code, err.message);
    }
  }
}
```

---

## Known Limitation — Dialog Opens in Background

**When a scan is triggered, the native WIA dialog may open behind your application window rather than in the foreground.**

When this happens, the taskbar button for the dialog will flash to signal that user interaction is required. The user must click the flashing taskbar button to bring the dialog to the front.

**Root cause**

This is a Windows focus-stealing prevention policy. Windows restricts which processes can forcibly take foreground focus. Because the WIA dialog is hosted inside a spawned PowerShell process — a separate process from your Node.js application — Windows may deny it the right to steal focus from the currently active window, sending it to the background instead.

**Impact**

- The scan still works correctly once the user clicks through.
- No data is lost.
- The library's Promise stays pending until the user interacts with (or cancels) the dialog.

**Workarounds (application-level)**

There is no API within scanos to guarantee foreground focus, as this is enforced by the OS. Application-level mitigations include:

1. **Notify the user before calling `scan()`** — display a prompt in your UI such as *"The scanner dialog is opening — check your taskbar if it does not appear automatically."*
2. **Minimise your own window before scanning** — if your app window is minimised, Windows is more likely to grant the spawned process foreground focus.
3. **Use a tray/background app architecture** — applications that do not hold foreground focus when triggering the scan are less likely to trigger the prevention policy.

This limitation is tracked as a known gap and may be addressed in a future release if a reliable cross-driver workaround is found.

---

## How It Works

```
Your code
  └── scan() / scanAndCompress()          (index.js)
        └── execFile('powershell.exe')    (spawns a child process)
              └── bin/scan.ps1            (PowerShell script)
                    └── WIA.CommonDialog  (Windows COM object)
                          └── Scanner hardware
```

1. **`scan()`** spawns `bin/scan.ps1` via `powershell.exe` with execution policy bypassed. The script instantiates `WIA.CommonDialog` and calls `ShowAcquireImage()`, which presents the native scanner UI. The acquired image is re-encoded to JPEG via `System.Drawing` and written to the requested path.

2. **`scanAndCompress()`** calls `scan()` internally, then checks the file size against the parsed `maxSize` limit. If the file exceeds the limit, it uses [sharp](https://sharp.pixelplumbing.com/) to binary-search the JPEG quality range and find the best quality that fits.

3. **Error translation** — the PowerShell script writes structured sentinel strings (`JOB_CANCELED`, `SCAN_ERROR`, `SAVE_FAILED`, `ENCODE_FAILED`) to stderr. `index.js` reads these and maps them to the appropriate `ScanError` code, so no raw WIA, COM, or OS strings leak to the caller.

---

## License

MIT — Copyright (c) 2026 Owais Khan
