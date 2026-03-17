/**
 * lib/ffmpeg-to-pcm.js
 * Converts any audio file to a raw mono Float32 PCM buffer using ffmpeg.
 * Shared by server.js (API route) and encode-cli.js.
 *
 * Requires: ffmpeg binary on PATH (or set FFMPEG_PATH in .env).
 */

'use strict';

const { spawn } = require('child_process');

/** Path to ffmpeg binary — override with FFMPEG_PATH env var. */
const FFMPEG_BIN = process.env.FFMPEG_PATH || 'ffmpeg';

/**
 * Load an audio file and return interleaved signed 16-bit PCM samples
 * resampled to targetSampleRate, mixed to mono, as a Float32Array.
 *
 * @param {string} inputPath        - Path to any audio file ffmpeg understands
 * @param {number} [targetSr=44100] - Output sample rate in Hz
 * @returns {Promise<Float32Array>} - Normalized -1..1 mono samples
 */
function audioFileToFloat32(inputPath, targetSr) {
  targetSr = targetSr || 44100;

  return new Promise((resolve, reject) => {
    // ffmpeg -i <input> -ac 1 -ar <sr> -f s16le -acodec pcm_s16le pipe:1
    // Writes raw signed 16-bit LE PCM to stdout.
    const proc = spawn(FFMPEG_BIN, [
      '-loglevel', 'error',     // suppress info/warnings
      '-i', inputPath,          // input file
      '-ac', '1',               // mix to mono
      '-ar', String(targetSr),  // resample
      '-f', 's16le',            // raw PCM container
      '-acodec', 'pcm_s16le',   // codec: signed 16-bit LE
      'pipe:1',                 // write to stdout
    ]);

    const chunks = [];
    proc.stdout.on('data', chunk => chunks.push(chunk));

    const errLines = [];
    proc.stderr.on('data', d => errLines.push(d.toString()));

    proc.on('error', err => {
      if (err.code === 'ENOENT') {
        reject(new Error(
          `ffmpeg not found. Install ffmpeg and ensure it is on your PATH, or set FFMPEG_PATH in .env.\n` +
          `Looking for: ${FFMPEG_BIN}`
        ));
      } else {
        reject(err);
      }
    });

    proc.on('close', code => {
      if (code !== 0) {
        return reject(new Error(`ffmpeg exited with code ${code}:\n${errLines.join('')}`));
      }
      const buf = Buffer.concat(chunks);
      // Interpret raw bytes as little-endian signed 16-bit integers
      const samples = new Float32Array(buf.length / 2);
      for (let i = 0; i < samples.length; i++) {
        samples[i] = buf.readInt16LE(i * 2) / 32768;
      }
      resolve(samples);
    });
  });
}

module.exports = { audioFileToFloat32 };
