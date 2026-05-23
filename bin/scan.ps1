param(
    [Parameter(Mandatory = $true)]
    [string]$outputPath
)

# ── 1. Acquire image via WIA ─────────────────────────────────────────────────
$image = $null
try {
    $wia   = New-Object -ComObject WIA.CommonDialog
    $image = $wia.ShowAcquireImage()
} catch {
    # Distinguish a real WIA/COM error from a user cancellation.
    # Cancellation surfaces as a $null return, not an exception.
    [Console]::Error.WriteLine("SCAN_ERROR: $($_.Exception.Message)")
    exit 1
}

# ShowAcquireImage() returns $null when the user dismisses the dialog
# without triggering a COM exception (driver-dependent behaviour).
if ($null -eq $image) {
    [Console]::Error.WriteLine("JOB_CANCELED")
    exit 1
}

# ── 2. Save raw WIA byte-map to a temp scratch file ──────────────────────────
$tempFile = [System.IO.Path]::GetTempFileName()

# Delete the 0-byte placeholder that GetTempFileName() creates;
# WIA.ImageFile.SaveFile() will refuse to overwrite an existing path.
Remove-Item -Path $tempFile -Force

try {
    $image.SaveFile($tempFile)
} catch {
    [Console]::Error.WriteLine("SAVE_FAILED: $_")
    exit 1
}

# ── 3. Re-encode to JPEG via System.Drawing ──────────────────────────────────
Add-Type -AssemblyName System.Drawing

$bmp = $null
try {
    $bmp = New-Object System.Drawing.Bitmap($tempFile)
    $bmp.Save($outputPath, [System.Drawing.Imaging.ImageFormat]::Jpeg)
} catch {
    [Console]::Error.WriteLine("ENCODE_FAILED: $_")
    exit 1
} finally {
    if ($null -ne $bmp) { $bmp.Dispose() }

    # Clean up the temp scratch file regardless of success or failure.
    if (Test-Path $tempFile) {
        Remove-Item -Path $tempFile -Force -ErrorAction SilentlyContinue
    }
}

exit 0
