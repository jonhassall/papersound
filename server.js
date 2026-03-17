/**
 * server.js — Express server for PaperSound
 *
 * Routes:
 *   GET  /               → encoder page
 *   GET  /decoder        → decoder page
 *   GET  /shared/*       → shared JS (core.js, fft.js) for browser import
 *   GET  /worklet/*      → AudioWorklet processor JS
 *   POST /api/encode     → multipart audio upload → PNG spectrogram download
 *
 * Requires ffmpeg on PATH (or set FFMPEG_PATH env var).
 * Usage: node server.js [port]
 */

'use strict';

require('dotenv').config();

const path    = require('path');
const fs      = require('fs');
const os      = require('os');
const express = require('express');
const multer  = require('multer');
const { createCanvas, loadImage } = require('@napi-rs/canvas');
const QRCode  = require('qrcode');
const { audioFileToFloat32 } = require('./lib/ffmpeg-to-pcm');
const { encodeAudio, spectrogramToImageData, DEFAULTS } = require('./shared/core');

const app  = express();
const PORT = process.env.PORT || process.argv[2] || 3000;

// ── Static routes ─────────────────────────────────────────────────────────────
const PUBLIC_DIR = path.join(__dirname, 'public');
const SHARED_DIR = path.join(__dirname, 'shared');

app.get('/', (_req, res) => res.sendFile(path.join(PUBLIC_DIR, 'encoder.html')));
app.get('/decoder', (_req, res) => res.sendFile(path.join(PUBLIC_DIR, 'decoder.html')));

// Serve shared/ JS at /shared/* so browser pages can <script src="/shared/core.js">
app.use('/shared',  express.static(SHARED_DIR));
// Serve worklet JS
app.use('/worklet', express.static(path.join(PUBLIC_DIR, 'worklet')));
// Serve everything else in public/ (icons, etc.)
app.use(express.static(PUBLIC_DIR));

// ── /api/encode ───────────────────────────────────────────────────────────────
// multer: store upload in OS temp dir, clean up after response
const upload = multer({
  dest: os.tmpdir(),
  limits: { fileSize: 200 * 1024 * 1024 }, // 200 MB
});

app.post('/api/encode', upload.single('file'), async (req, res) => {
  if (!req.file) {
    return res.status(400).json({ error: 'No file uploaded. Use field name "file".' });
  }

  const tmpPath = req.file.path;

  try {
    // Parse optional query params
    const fftSize  = parseInt(req.query.fft,  10) || DEFAULTS.fftSize;
    const hopSize  = parseInt(req.query.hop,  10) || DEFAULTS.hopSize;
    const freqMin  = parseInt(req.query.fmin, 10) || DEFAULTS.freqMin;
    const freqMax  = parseInt(req.query.fmax, 10) || DEFAULTS.freqMax;
    const pxPerCol = parseInt(req.query.ppc,  10) || DEFAULTS.pxPerCol;
    const sr       = DEFAULTS.sampleRate;

    // 1. Decode audio to raw float PCM via ffmpeg
    const samples = await audioFileToFloat32(tmpPath, sr);

    // 2. Encode to spectrogram
    const { spectrogram, metadata } = encodeAudio(samples, sr, { fftSize, hopSize, freqMin, freqMax, pxPerCol });

    // 3. Render image data
    const { data, width, height, qrRect } = spectrogramToImageData(spectrogram, metadata);

    // 4. Paint onto node-canvas
    const canvas = createCanvas(width, height);
    const ctx    = canvas.getContext('2d');
    const imgData = ctx.createImageData(width, height);
    imgData.data.set(data);
    ctx.putImageData(imgData, 0, 0);

    // 5. Generate QR code and stamp it onto the canvas
    const qrDataUrl = await QRCode.toDataURL(JSON.stringify(metadata), {
      width:  qrRect.size,
      margin: 0,
      color:  { dark: '#000000', light: '#ffffff' },
    });
    const qrImg = await loadImage(qrDataUrl);
    ctx.drawImage(qrImg, qrRect.x, qrRect.y, qrRect.size, qrRect.size);

    // 6. Send PNG to client
    const originalName = req.file.originalname || 'audio';
    const baseName = path.basename(originalName, path.extname(originalName));
    const pngBuf = canvas.toBuffer('image/png');
    res.setHeader('Content-Type', 'image/png');
    res.setHeader('Content-Disposition', `attachment; filename="${baseName}-papersound.png"`);
    res.end(pngBuf);

  } catch (err) {
    console.error('[/api/encode]', err.message);
    if (!res.headersSent) {
      res.status(500).json({ error: err.message });
    }
  } finally {
    // Clean up temp file
    fs.unlink(tmpPath, () => {});
  }
});

// ── 404 handler ───────────────────────────────────────────────────────────────
app.use((_req, res) => res.status(404).json({ error: 'Not found' }));

// ── Start ─────────────────────────────────────────────────────────────────────
app.listen(PORT, () => {
  console.log(`\n🔊 PaperSound server running`);
  console.log(`   Encoder : http://localhost:${PORT}/`);
  console.log(`   Decoder : http://localhost:${PORT}/decoder`);
  console.log(`   API     : POST http://localhost:${PORT}/api/encode  (field: file)\n`);
});
