/**
 * synth-processor.js — AudioWorklet processor for live camera scanning
 *
 * Receives { freqs: Float32Array, gains: Float32Array } messages via port
 * and synthesizes a mix of sine waves in real-time using phase accumulators.
 *
 * Main thread usage:
 *   await audioCtx.audioWorklet.addModule('/worklet/synth-processor.js');
 *   const node = new AudioWorkletNode(audioCtx, 'papersound-synth');
 *   node.port.postMessage({ freqs: Float32Array([440, 880]), gains: Float32Array([0.5, 0.3]) });
 *   node.connect(audioCtx.destination);
 */

const MAX_PARTIALS = 64;

class PaperSoundSynthProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    // Phase accumulators and current envelope for each partial
    this._phases = new Float32Array(MAX_PARTIALS);
    this._freqs  = new Float32Array(MAX_PARTIALS);
    this._gains  = new Float32Array(MAX_PARTIALS);
    this._targetGains = new Float32Array(MAX_PARTIALS);
    this._count  = 0;

    // Smoothing factor for gain transitions (prevents clicks)
    this._smooth = 0.995;

    this.port.onmessage = (e) => {
      const { freqs, gains } = e.data;
      if (!freqs || !gains) return;
      const n = Math.min(freqs.length, MAX_PARTIALS);
      this._count = n;

      // Update frequencies; reset phase only if frequency changes significantly
      for (let i = 0; i < n; i++) {
        if (Math.abs(this._freqs[i] - freqs[i]) > 1) {
          this._freqs[i]  = freqs[i];
          this._phases[i] = 0;
        }
        this._targetGains[i] = gains[i];
      }
      // Zero out any extras
      for (let i = n; i < MAX_PARTIALS; i++) {
        this._targetGains[i] = 0;
      }
    };
  }

  process(_inputs, outputs) {
    const output = outputs[0][0]; // mono
    if (!output) return true;

    const sr     = sampleRate; // AudioWorkletGlobalScope provides this
    const twoPi  = 2 * Math.PI;
    const smooth = this._smooth;

    output.fill(0);

    for (let i = 0; i < this._count; i++) {
      const freq = this._freqs[i];
      if (freq <= 0) continue;

      // Smooth gain to target
      this._gains[i] = this._gains[i] * smooth + this._targetGains[i] * (1 - smooth);
      const gain = this._gains[i];
      if (gain < 1e-5) continue;

      const phaseInc = twoPi * freq / sr;
      let phase = this._phases[i];

      for (let s = 0; s < output.length; s++) {
        output[s] += Math.sin(phase) * gain;
        phase += phaseInc;
      }
      // Wrap phase to avoid floating-point drift
      this._phases[i] = phase % twoPi;
    }

    // Normalize to prevent clipping (scale by active partial count)
    const norm = this._count > 0 ? 1 / Math.sqrt(this._count) : 1;
    for (let s = 0; s < output.length; s++) {
      output[s] *= norm;
    }

    return true; // keep processor alive
  }
}

registerProcessor('papersound-synth', PaperSoundSynthProcessor);
