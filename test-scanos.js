const { scan, scanAndCompress, ScanError } = require('./index.js');
const path = require('path');

async function runLocalValidation() {
  try {
    console.log("🚀 [Test 1] Starting basic scan...");
    const result1 = await scan({ outputPath: path.join(__dirname, 'test_output_basic.jpg') });
    console.log(`✅ Test 1 Success! File written to: ${result1}`);

    console.log("\n🚀 [Test 2] Starting compression scan (Target: under 500kb)...");
    const result2 = await scanAndCompress({
      outputPath: path.join(__dirname, 'test_output_compressed.jpg'),
      maxSize: '500kb',
    });
    console.log(`✅ Test 2 Success! Optimized file written to: ${result2}`);

  } catch (err) {
    if (!(err instanceof ScanError)) throw err; // re-throw unexpected errors

    switch (err.code) {
      case ScanError.CODES.SCAN_CANCELED:
        console.warn("⚠️ Scan canceled:", err.message);
        break;
      case ScanError.CODES.SCAN_FAILED:
        console.error("❌ Scanner error:", err.message);
        break;
      case ScanError.CODES.COMPRESS_FAILED:
        console.error("❌ Compression error:", err.message);
        break;
      case ScanError.CODES.INVALID_ARGUMENT:
        console.error("❌ Bad argument:", err.message);
        break;
      default:
        console.error("❌ Unexpected ScanError:", err.code, err.message);
    }
  }
}

runLocalValidation();
