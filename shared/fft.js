/**
 * fft.js — Cooley-Tukey radix-2 in-place FFT
 * Works identically in browser (via <script>) and Node.js (require/import).
 * No external dependencies.
 */

'use strict';

/**
 * In-place radix-2 Cooley-Tukey FFT.
 * @param {Float64Array|Float32Array|number[]} re - Real parts (mutated in place)
 * @param {Float64Array|Float32Array|number[]} im - Imaginary parts (mutated in place)
 * Both arrays must have the same power-of-2 length.
 */
function fft(re, im) {
  const n = re.length;
  if (n !== im.length) throw new Error('re and im must be the same length');
  if ((n & (n - 1)) !== 0) throw new Error('FFT size must be a power of 2');

  // Bit-reversal permutation
  let j = 0;
  for (let i = 1; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      let t = re[i]; re[i] = re[j]; re[j] = t;
      t = im[i]; im[i] = im[j]; im[j] = t;
    }
  }

  // Cooley-Tukey butterfly
  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1;
    const wRe = Math.cos(-2 * Math.PI / len);
    const wIm = Math.sin(-2 * Math.PI / len);
    for (let i = 0; i < n; i += len) {
      let curRe = 1, curIm = 0;
      for (let k = 0; k < half; k++) {
        const uRe = re[i + k];
        const uIm = im[i + k];
        const vRe = re[i + k + half] * curRe - im[i + k + half] * curIm;
        const vIm = re[i + k + half] * curIm + im[i + k + half] * curRe;
        re[i + k]        = uRe + vRe;
        im[i + k]        = uIm + vIm;
        re[i + k + half] = uRe - vRe;
        im[i + k + half] = uIm - vIm;
        const nextRe = curRe * wRe - curIm * wIm;
        curIm = curRe * wIm + curIm * wRe;
        curRe = nextRe;
      }
    }
  }
}

/**
 * Compute magnitude spectrum from complex FFT output.
 * Returns only the first (n/2 + 1) bins (positive frequencies).
 * @param {Float64Array|number[]} re
 * @param {Float64Array|number[]} im
 * @returns {Float32Array} magnitude[0..n/2]
 */
function magnitude(re, im) {
  const n = re.length;
  const half = (n >> 1) + 1;
  const mag = new Float32Array(half);
  for (let i = 0; i < half; i++) {
    mag[i] = Math.sqrt(re[i] * re[i] + im[i] * im[i]);
  }
  return mag;
}

// ── Export: CommonJS (Node) + browser global ──────────────────────────────────
if (typeof module !== 'undefined' && module.exports) {
  module.exports = { fft, magnitude };
} else if (typeof self !== 'undefined') {
  // browser or AudioWorklet scope
  self.PaperSound = self.PaperSound || {};
  self.PaperSound.fft = fft;
  self.PaperSound.magnitude = magnitude;
}
