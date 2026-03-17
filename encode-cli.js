#!/usr/bin/env node
/**
 * encode-cli.js — Command-line encoder for PaperSound
 *
 * Usage:
 *   node encode-cli.js <input-audio> <output.png> [options]
 *
 * Options:
 *   --fft  <size>   FFT window size (default: 2048, must be power of 2)
 *   --hop  <size>   Hop size between frames (default: 512)
 *   --fmin <hz>     Minimum frequency in Hz (default: 20)
 *   --fmax <hz>     Maximum frequency in Hz (default: 16000)
 *
 * Example:
 *   node encode-cli.js mysong.mp3 mysong-strip.png --fmax 8000
 *
 * Requires ffmpeg on PATH or FFMPEG_PATH environment variable set.
 */

'use strict';

const path    = require('path');
const fs      = require('fs');
const { createCanvas, loadImage } = require('@napi-rs/canvas');
const QRCode  = require('qrcode');
const { audioFileToFloat32 } = require('./lib/ffmpeg-to-pcm');
const { encodeAudio, spectrogramToImageData, DEFAULTS } = require('./shared/core');

// ── Argument parsing ──────────────────────────────────────────────────────────
function parseArgs(argv) {
  const positional = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith('--')) {
      flags[argv[i].slice(2)] = argv[i + 1];
      i++;
    } else {
      positional.push(argv[i]);
    }
  }
  return { positional, flags };
}

const { positional, flags } = parseArgs(process.argv.slice(2));

if (positional.length < 2) {
  console.error('Usage: node encode-cli.js <input-audio> <output.png> [--fft 2048] [--hop 512] [--fmin 20] [--fmax 16000]');
  process.exit(1);
}

const inputPath  = path.resolve(positional[0]);
const outputPath = path.resolve(positional[1]);

if (!fs.existsSync(inputPath)) {
  console.error(`Error: Input file not found: ${inputPath}`);
  process.exit(1);
}

const opts = {
  fftSize:  parseInt(flags.fft,  10) || DEFAULTS.fftSize,
  hopSize:  parseInt(flags.hop,  10) || DEFAULTS.hopSize,
  freqMin:  parseInt(flags.fmin, 10) || DEFAULTS.freqMin,
  freqMax:  parseInt(flags.fmax, 10) || DEFAULTS.freqMax,
  pxPerCol: parseInt(flags.ppc,  10) || DEFAULTS.pxPerCol,
};

// ── Main ──────────────────────────────────────────────────────────────────────
(async function main() {
  const sr = DEFAULTS.sampleRate;

  console.log(`Input : ${inputPath}`);
  console.log(`Output: ${outputPath}`);
  console.log(`Opts  : fft=${opts.fftSize}  hop=${opts.hopSize}  freq=${opts.freqMin}-${opts.freqMax} Hz  ppc=${opts.pxPerCol}`);

  // 1. Decode audio
  process.stdout.write('Decoding audio... ');
  const samples = await audioFileToFloat32(inputPath, sr);
  console.log(`${(samples.length / sr).toFixed(2)}s @ ${sr} Hz`);

  // 2. Encode spectrogram
  process.stdout.write('Computing spectrogram... ');
  const { spectrogram, metadata } = encodeAudio(samples, sr, opts);
  console.log(`${metadata.cols} columns`);

  // 3. Render image
  process.stdout.write('Rendering image... ');
  const { data, width, height, qrRect } = spectrogramToImageData(spectrogram, metadata);
  const canvas = createCanvas(width, height);
  const ctx    = canvas.getContext('2d');
  const imgData = ctx.createImageData(width, height);
  imgData.data.set(data);
  ctx.putImageData(imgData, 0, 0);
  console.log(`${width}×${height} px`);

  // 4. Generate and stamp QR code
  process.stdout.write('Generating QR code... ');
  const qrDataUrl = await QRCode.toDataURL(JSON.stringify(metadata), {
    width:  qrRect.size,
    margin: 0,
    color:  { dark: '#000000', light: '#ffffff' },
  });
  const qrImg = await loadImage(qrDataUrl);
  ctx.drawImage(qrImg, qrRect.x, qrRect.y, qrRect.size, qrRect.size);
  console.log('done');

  // 5. Save PNG
  process.stdout.write(`Writing PNG... `);
  const pngBuf = canvas.toBuffer('image/png');
  fs.writeFileSync(outputPath, pngBuf);
  console.log(`${(pngBuf.length / 1024).toFixed(1)} KB`);

  console.log(`\n✅ Done → ${outputPath}`);
})().catch(err => {
  console.error('\n❌ Error:', err.message);
  process.exit(1);
});
