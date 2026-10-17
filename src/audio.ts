/**
 * Live beat / bass / energy detection with the Web Audio analyser.
 * Beat = spectral flux in the low band above an adaptive threshold (mean + k·std
 * over the last ~1 s), with a refractory gap so one kick fires once.
 */
export interface AudioFrame { beat: boolean; bass: number; energy: number; flux: number; bpm: number }

export class AudioEngine {
  ctx: AudioContext | null = null;
  analyser: AnalyserNode | null = null;
  source: AudioNode | null = null;
  el: HTMLAudioElement | null = null;
  private freq = new Uint8Array(0);
  private time = new Float32Array(0);
  private prevLow = new Float32Array(0);
  private fluxHist: number[] = [];
  private lastBeat = -1;
  private beatTimes: number[] = [];
  private bassAvg = 0.2;
  private energyAvg = 0.1;
  beats = 0;

  private ensure() {
    if (!this.ctx) {
      this.ctx = new AudioContext({ latencyHint: "interactive" });
      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 2048;
      this.analyser.smoothingTimeConstant = 0.15;
      this.freq = new Uint8Array(this.analyser.frequencyBinCount);
      this.time = new Float32Array(this.analyser.fftSize);
    }
    this.source?.disconnect();
    if (this.el) { this.el.pause(); this.el = null; }
    void this.ctx.resume();
    return this.ctx;
  }

  async useMic() {
    const ctx = this.ensure();
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    });
    this.source = ctx.createMediaStreamSource(stream);
    this.source.connect(this.analyser!); // not to speakers: no feedback
    return stream.getAudioTracks()[0]?.label || "Microphone";
  }

  async useFile(file: Blob) {
    const ctx = this.ensure();
    const el = new Audio(URL.createObjectURL(file));
    el.loop = true;
    el.crossOrigin = "anonymous";
    this.el = el;
    this.source = ctx.createMediaElementSource(el);
    this.source.connect(this.analyser!);
    this.analyser!.connect(ctx.destination);
    await el.play();
  }

  read(now: number): AudioFrame {
    const out: AudioFrame = { beat: false, bass: 0, energy: 0, flux: 0, bpm: 0 };
    const a = this.analyser;
    if (!a || !this.ctx) return out;
    a.getByteFrequencyData(this.freq);
    a.getFloatTimeDomainData(this.time);
    const hz = this.ctx.sampleRate / a.fftSize;
    const lowEnd = Math.max(2, Math.round(150 / hz));
    if (this.prevLow.length !== lowEnd) this.prevLow = new Float32Array(lowEnd);
    let bass = 0, flux = 0;
    for (let i = 1; i < lowEnd; i++) {
      const v = this.freq[i]! / 255;
      bass += v;
      flux += Math.max(0, v - this.prevLow[i]!);
      this.prevLow[i] = v;
    }
    bass /= lowEnd - 1;
    let rms = 0;
    for (let i = 0; i < this.time.length; i++) rms += this.time[i]! * this.time[i]!;
    rms = Math.sqrt(rms / this.time.length);
    // Normalise to a slow running average so quiet rooms and loud boards both work.
    this.bassAvg += (bass - this.bassAvg) * 0.01;
    this.energyAvg += (rms - this.energyAvg) * 0.01;
    out.bass = Math.min(1, bass / Math.max(0.05, this.bassAvg * 1.6));
    out.energy = Math.min(1, rms / Math.max(0.01, this.energyAvg * 1.8));
    out.flux = flux;
    const h = this.fluxHist;
    h.push(flux);
    if (h.length > 60) h.shift();
    const mean = h.reduce((s, x) => s + x, 0) / h.length;
    const sd = Math.sqrt(h.reduce((s, x) => s + (x - mean) ** 2, 0) / h.length);
    if (h.length > 20 && flux > mean + 1.4 * sd && flux > 0.04 && now - this.lastBeat > 0.26) {
      out.beat = true;
      this.lastBeat = now;
      this.beats++;
      this.beatTimes.push(now);
      if (this.beatTimes.length > 16) this.beatTimes.shift();
    }
    if (this.beatTimes.length > 4) {
      const gaps = this.beatTimes.slice(1).map((t, i) => t - this.beatTimes[i]!).sort((x, y) => x - y);
      const med = gaps[gaps.length >> 1]!;
      let bpm = 60 / med;
      while (bpm < 80) bpm *= 2;
      while (bpm > 180) bpm /= 2;
      out.bpm = Math.round(bpm);
    }
    return out;
  }
}
