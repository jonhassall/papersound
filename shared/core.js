/**
 * core.js — Isomorphic spectrogram encode/decode/synthesis
 * Works in Node.js (require) and browser (<script>).
 * Depends on fft.js being loaded first (or required).
 *
 * Image format:
 *   - Horizontal strip: X = time (left→right), Y = frequency (top=high, bottom=low)
 *   - Height: STRIP_HEIGHT (256) px fixed
 *   - Left QR_WIDTH (130) px: QR code area (2px border + 128x128 QR)
 *   - Remaining columns: spectrogram (one column per FFT hop)
 *   - Top RULER_HEIGHT (8) px of each spectrogram column: timing ruler ticks
 *   - 2px black frame border around entire image
 */

'use strict';

// ── Resolve FFT functions (Node or browser) ───────────────────────────────────
/** @type {{fft: Function, magnitude: Function}} */
const _fft = (typeof require === 'function')
  ? require('./fft.js')
  : { fft: self.PaperSound.fft, magnitude: self.PaperSound.magnitude };

// ── Constants ─────────────────────────────────────────────────────────────────
const STRIP_HEIGHT  = 256;   // px — fixed image height
const QR_WIDTH      = 130;   // px — reserved for QR code (2px border + 128px QR)
const RULER_HEIGHT  = 8;     // px — timing ruler at top of spectrogram area
const BORDER        = 2;     // px — black border frame
const DB_MIN        = -80;   // dB — silence floor
const DB_MAX        = 0;     // dB — max amplitude

// Default encode options
const DEFAULTS = {
  fftSize:    2048,
  hopSize:    512,
  freqMin:    20,
  freqMax:    16000,
  sampleRate: 44100,
  pxPerCol:   4,    // pixels wide per spectrogram column (scale for print resolution)
};

// ── Hann window ───────────────────────────────────────────────────────────────
function makeHannWindow(size) {
  const w = new Float32Array(size);
  for (let i = 0; i < size; i++) {
    w[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (size - 1)));
  }
  return w;
}

// ── Map linear frequency bin index → pixel row (top=high freq, bottom=low) ───
function freqBinToRow(binIndex, totalBins, freqMin, freqMax, sampleRate, stripHeight) {
  const freq = (binIndex / totalBins) * (sampleRate / 2);
  if (freq < freqMin || freq > freqMax) return -1;
  const norm = (freq - freqMin) / (freqMax - freqMin); // 0=low, 1=high
  return Math.round((1 - norm) * (stripHeight - 1));   // row 0=top=high
}

// ── Encode: audio samples → spectrogram columns ───────────────────────────────
/**
 * @param {Float32Array} samples   - Mono PCM audio samples, normalized -1..1
 * @param {number}       sampleRate
 * @param {object}       [opts]    - { fftSize, hopSize, freqMin, freqMax }
 * @returns {{ spectrogram: Uint8Array[], metadata: object }}
 *   spectrogram — array of columns, each Uint8Array of length STRIP_HEIGHT (0-255 amplitude)
 *   metadata    — parameters needed to reconstruct audio
 */
function encodeAudio(samples, sampleRate, opts) {
  const { fftSize, hopSize, freqMin, freqMax, pxPerCol } = Object.assign({}, DEFAULTS, { sampleRate }, opts);
  const hannWin  = makeHannWindow(fftSize);
  const numBins  = fftSize / 2 + 1;
  // Normalise raw FFT magnitudes to ~0-1 range.
  // A Hann-windowed full-scale sine peaks at ≈ fftSize/4, so dividing by fftSize/2
  // maps it to ≈0.5 (≈ -6 dB), giving good dynamic range across the 0-255 pixel space.
  const magScale = fftSize * 0.5;
  const re = new Float64Array(fftSize);
  const im = new Float64Array(fftSize);

  const columns = [];
  const totalFrames = Math.floor((samples.length - fftSize) / hopSize) + 1;

  for (let frame = 0; frame < totalFrames; frame++) {
    const start = frame * hopSize;

    // Apply Hann window
    for (let i = 0; i < fftSize; i++) {
      re[i] = (start + i < samples.length ? samples[start + i] : 0) * hannWin[i];
      im[i] = 0;
    }

    _fft.fft(re, im);
    const mag = _fft.magnitude(re, im);

    // Build pixel column (STRIP_HEIGHT rows)
    const col = new Uint8Array(STRIP_HEIGHT);
    for (let b = 0; b < numBins; b++) {
      const row = freqBinToRow(b, numBins - 1, freqMin, freqMax, sampleRate, STRIP_HEIGHT);
      if (row < 0) continue;
      // Normalise magnitude then convert to dB, map to 0-255
      const normMag = mag[b] / magScale;
      const db = normMag > 1e-12 ? 20 * Math.log10(normMag) : DB_MIN;
      const norm = Math.max(0, Math.min(1, (db - DB_MIN) / (DB_MAX - DB_MIN)));
      // Accumulate (multiple bins can map to same row; keep brightest)
      if (norm * 255 > col[row]) col[row] = Math.round(norm * 255);
    }

    columns.push(col);
  }

  const duration = samples.length / sampleRate;
  const metadata = { v: 1, dur: Math.round(duration * 1000) / 1000, sr: sampleRate,
    f0: freqMin, f1: freqMax, fft: fftSize, hop: hopSize,
    cols: columns.length, h: STRIP_HEIGHT, ppc: pxPerCol };

  return { spectrogram: columns, metadata };
}

// ── Render: spectrogram + metadata → RGBA pixel buffer ───────────────────────
/**
 * Renders the full printable strip into a raw RGBA Uint8ClampedArray.
 * The QR code square is left as a white placeholder (caller stamps it).
 * @param {Uint8Array[]} spectrogram
 * @param {object}       metadata
 * @returns {{ data: Uint8ClampedArray, width: number, height: number, qrRect: object }}
 *   qrRect — { x, y, size } where QR should be drawn
 */
function spectrogramToImageData(spectrogram, metadata) {
  const { cols, h } = metadata;
  const pxPerCol    = metadata.ppc || 1;
  const spectroWidth = cols * pxPerCol;
  const totalWidth   = BORDER + QR_WIDTH + spectroWidth + BORDER;
  // Height: top border + ruler + spectrogram rows + bottom border
  const totalHeight  = BORDER + RULER_HEIGHT + h + BORDER;
  const data = new Uint8ClampedArray(totalWidth * totalHeight * 4);

  // Fill white background
  for (let i = 0; i < data.length; i += 4) {
    data[i] = 255; data[i+1] = 255; data[i+2] = 255; data[i+3] = 255;
  }

  function setPixel(x, y, r, g, b) {
    if (x < 0 || x >= totalWidth || y < 0 || y >= totalHeight) return;
    const idx = (y * totalWidth + x) * 4;
    data[idx] = r; data[idx+1] = g; data[idx+2] = b; data[idx+3] = 255;
  }

  // Black border frame
  for (let x = 0; x < totalWidth; x++) {
    for (let b = 0; b < BORDER; b++) {
      setPixel(x, b, 0, 0, 0);
      setPixel(x, totalHeight - 1 - b, 0, 0, 0);
    }
  }
  for (let y = 0; y < totalHeight; y++) {
    for (let b = 0; b < BORDER; b++) {
      setPixel(b, y, 0, 0, 0);
      setPixel(totalWidth - 1 - b, y, 0, 0, 0);
    }
  }

  // Vertical separator line between QR area and spectrogram
  const sepX = BORDER + QR_WIDTH;
  for (let y = 0; y < totalHeight; y++) setPixel(sepX, y, 0, 0, 0);

  // Timing ruler ticks (top RULER_HEIGHT rows of spectrogram area)
  // 1 tick per second; each tick is colsPerSec * pxPerCol pixels wide
  const colsPerSec = metadata.sr / metadata.hop;
  const spectroX0  = BORDER + QR_WIDTH + 1;
  for (let s = 0; s * colsPerSec < cols; s++) {
    const cx = spectroX0 + Math.round(s * colsPerSec) * pxPerCol;
    const tickColor = (s % 2 === 0) ? 0 : 180;
    const tickW = Math.max(pxPerCol, Math.round(colsPerSec * pxPerCol / 2));
    for (let ry = BORDER; ry < BORDER + RULER_HEIGHT; ry++) {
      for (let dx = 0; dx < tickW && cx + dx < totalWidth - BORDER; dx++) {
        setPixel(cx + dx, ry, tickColor, tickColor, tickColor);
      }
    }
  }

  // Spectrogram pixels — render each logical column pxPerCol pixels wide
  for (let col = 0; col < cols; col++) {
    for (let p = 0; p < pxPerCol; p++) {
      const px = spectroX0 + col * pxPerCol + p;
      for (let row = 0; row < h; row++) {
        const py = BORDER + RULER_HEIGHT + row;
        const v = spectrogram[col][row];
        setPixel(px, py, v, v, v);
      }
    }
  }

  // QR placeholder area — white (caller draws QR here)
  // qrRect: 2px inset from the border, 128×128
  const qrRect = { x: BORDER, y: BORDER, size: QR_WIDTH - BORDER };

  return { data, width: totalWidth, height: totalHeight, qrRect };
}

// ── Decode: RGBA image pixels → spectrogram columns ──────────────────────────
/**
 * Reads the spectrogram pixel columns from an already-rectified image.
 * @param {Uint8ClampedArray} data   - RGBA pixels
 * @param {number}            width
 * @param {number}            height
 * @param {object}            metadata - from QR code
 * @returns {Float32Array[]} spectrogram columns (amplitude 0..1)
 */
function imageDataToSpectrogram(data, width, height, metadata) {
  const { cols, h } = metadata;
  const pxPerCol  = metadata.ppc || 1;
  const spectroX0 = BORDER + QR_WIDTH + 1;
  const spectroY0 = BORDER + RULER_HEIGHT;
  const result = [];

  for (let col = 0; col < cols; col++) {
    // Sample from the centre pixel of each scaled column
    const px = spectroX0 + col * pxPerCol + Math.floor(pxPerCol / 2);
    if (px >= width) break;
    const colData = new Float32Array(h);
    for (let row = 0; row < h; row++) {
      const py = spectroY0 + row;
      if (py >= height) break;
      const idx = (py * width + px) * 4;
      // Grayscale: use red channel
      colData[row] = data[idx] / 255;
    }
    result.push(colData);
  }
  return result;
}

// ── Griffin-Lim phase reconstruction ─────────────────────────────────────────
/**
 * Reconstructs audio from a magnitude spectrogram using Griffin-Lim.
 * @param {Float32Array[]} spectrogram - columns from imageDataToSpectrogram (0..1 normalized)
 * @param {object} metadata
 * @param {number} [iterations=20]
 * @returns {Float32Array} mono PCM samples
 */
function spectrogramToAudio(spectrogram, metadata, iterations) {
  iterations = iterations || 20;
  const { fft: fftSize, hop: hopSize, sr: sampleRate, f0: freqMin, f1: freqMax, h } = metadata;
  const numBins = fftSize / 2 + 1;
  const numCols = spectrogram.length;
  const signalLen = (numCols - 1) * hopSize + fftSize;
  const hannWin = makeHannWindow(fftSize);

  // Build magnitude matrix [numBins × numCols] from pixel columns
  const mag = new Array(numBins);
  for (let b = 0; b < numBins; b++) {
    mag[b] = new Float32Array(numCols);
    const row = freqBinToRow(b, numBins - 1, freqMin, freqMax, sampleRate, h);
    if (row < 0) continue;
    for (let c = 0; c < numCols; c++) {
      // dB inverse: pixel 0-1 → dB → linear magnitude, scaled back to FFT space
      const norm = c < spectrogram.length ? spectrogram[c][row] : 0;
      const db = norm * (DB_MAX - DB_MIN) + DB_MIN;
      mag[b][c] = Math.pow(10, db / 20) * (fftSize * 0.5);
    }
  }

  // Initialize random phase
  const phase = new Array(numBins);
  for (let b = 0; b < numBins; b++) {
    phase[b] = new Float32Array(numCols);
    for (let c = 0; c < numCols; c++) {
      phase[b][c] = Math.random() * 2 * Math.PI;
    }
  }

  const signal = new Float32Array(signalLen);
  const re = new Float64Array(fftSize);
  const im = new Float64Array(fftSize);

  for (let iter = 0; iter < iterations; iter++) {
    // iSTFT: synthesize signal from magnitude+phase
    signal.fill(0);
    const norm = new Float32Array(signalLen);

    for (let c = 0; c < numCols; c++) {
      // Build complex spectrum
      for (let b = 0; b < numBins; b++) {
        re[b] = mag[b][c] * Math.cos(phase[b][c]);
        im[b] = mag[b][c] * Math.sin(phase[b][c]);
      }
      // Mirror for real IFFT
      for (let b = numBins; b < fftSize; b++) {
        const mirror = fftSize - b;
        re[b] =  re[mirror];
        im[b] = -im[mirror];
      }
      // IFFT (conjugate, FFT, conjugate, scale)
      for (let i = 0; i < fftSize; i++) im[i] = -im[i];
      _fft.fft(re, im);
      for (let i = 0; i < fftSize; i++) { re[i] /= fftSize; im[i] = -im[i] / fftSize; }

      // Overlap-add
      const start = c * hopSize;
      for (let i = 0; i < fftSize; i++) {
        signal[start + i] += re[i] * hannWin[i];
        norm[start + i]   += hannWin[i] * hannWin[i];
      }
    }

    // Normalize by window overlap
    for (let i = 0; i < signalLen; i++) {
      if (norm[i] > 1e-8) signal[i] /= norm[i];
    }

    if (iter === iterations - 1) break; // No need to re-analyze on last iteration

    // Re-analyze to update phase
    for (let c = 0; c < numCols; c++) {
      const start = c * hopSize;
      for (let i = 0; i < fftSize; i++) {
        re[i] = (start + i < signalLen ? signal[start + i] : 0) * hannWin[i];
        im[i] = 0;
      }
      _fft.fft(re, im);
      for (let b = 0; b < numBins; b++) {
        phase[b][c] = Math.atan2(im[b], re[b]);
      }
    }
  }

  return signal;
}

// ── Live synthesis: get freq+gain pairs for one column ───────────────────────
/**
 * Returns frequency/gain pairs for additive synthesis of one spectrogram column.
 * Used by the live camera scanner.
 * @param {Float32Array[]} spectrogram
 * @param {number}         colIndex
 * @param {object}         metadata
 * @param {number}         [topN=64]   - maximum partials to return (most energetic)
 * @returns {{ freqs: Float32Array, gains: Float32Array }}
 */
function synthesizeFrame(spectrogram, colIndex, metadata, topN) {
  topN = topN || 64;
  const { fft: fftSize, sr: sampleRate, f0: freqMin, f1: freqMax, h } = metadata;
  const numBins = fftSize / 2 + 1;
  const col = colIndex < spectrogram.length ? spectrogram[colIndex] : null;

  const pairs = [];
  for (let b = 0; b < numBins; b++) {
    const freq = (b / (numBins - 1)) * (sampleRate / 2);
    if (freq < freqMin || freq > freqMax) continue;
    const row = freqBinToRow(b, numBins - 1, freqMin, freqMax, sampleRate, h);
    if (row < 0) continue;
    const normAmp = col ? col[row] : 0;
    if (normAmp < 0.01) continue;
    // Convert normalized pixel back to linear gain
    const db = normAmp * (DB_MAX - DB_MIN) + DB_MIN;
    const gain = Math.pow(10, db / 20);
    pairs.push({ freq, gain });
  }

  // Keep topN loudest partials
  pairs.sort((a, b) => b.gain - a.gain);
  const limited = pairs.slice(0, topN);
  const freqs = new Float32Array(limited.length);
  const gains = new Float32Array(limited.length);
  limited.forEach((p, i) => { freqs[i] = p.freq; gains[i] = p.gain; });
  return { freqs, gains };
}

// ── Constants export ──────────────────────────────────────────────────────────
const LAYOUT = { STRIP_HEIGHT, QR_WIDTH, RULER_HEIGHT, BORDER };

// ── Export ────────────────────────────────────────────────────────────────────
if (typeof module !== 'undefined' && module.exports) {
  module.exports = { encodeAudio, spectrogramToImageData, imageDataToSpectrogram,
    spectrogramToAudio, synthesizeFrame, LAYOUT, DEFAULTS };
} else {
  self.PaperSound = self.PaperSound || {};
  Object.assign(self.PaperSound, { encodeAudio, spectrogramToImageData, imageDataToSpectrogram,
    spectrogramToAudio, synthesizeFrame, LAYOUT, DEFAULTS });
}
