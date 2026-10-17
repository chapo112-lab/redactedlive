/**
 * Live beat / bass / energy detection with the Web Audio analyser.
 * Beat = spectral flux in the low band above an adaptive threshold (mean + k·std
 * over the last ~1 s), with a refractory gap so one kick fires once.
 */
export interface AudioFrame { bassRaw: number; mid: number; hi: number; hiHit: boolean; beat: boolean; bass: number; energy: number; flux: number; bpm: number }

export class AudioEngine {
  ctx: AudioContext | null = null;
  analyser: AnalyserNode | null = null;
  source: AudioNode | null = null;
  el: HTMLAudioElement | null = null;
  /** Master output: analyser -> out -> speakers. `tap` listens after the gain (for checks). */
  out: GainNode | null = null;
  tap: AnalyserNode | null = null;
  volume = 1;
  private freq = new Uint8Array(0);
  private time = new Float32Array(0);
  private prevLow = new Float32Array(0);
  private fluxHist: number[] = [];
  private lastBeat = -1;
  private beatTimes: number[] = [];
  private bassAvg = 0.2;
  private hiAvg = 0.05;
  private midAvg = 0.05;
  private prevHi = 0;
  private hiFluxHist: number[] = [];
  private lastHi = -1;
  private energyAvg = 0.1;
  beats = 0;

  /** Create/resume the context. Call synchronously inside every user gesture. */
  unlock() {
    if (!this.ctx) this.make();
    if (this.ctx!.state !== "running") void this.ctx!.resume().catch(() => {});
    if (this.el) { this.el.muted = false; if (this.el.volume === 0) this.el.volume = 1; }
  }
  setVolume(v: number) { this.volume = v; if (this.out && this.ctx) this.out.gain.setTargetAtTime(v, this.ctx.currentTime, 0.02); }
  /** RMS measured after the output gain, i.e. what is actually sent to the speakers. */
  outputRms() {
    if (!this.tap) return 0;
    const b = new Float32Array(this.tap.fftSize); this.tap.getFloatTimeDomainData(b);
    let s = 0; for (const x of b) s += x * x; return Math.sqrt(s / b.length);
  }
  private make() {
    {
      this.ctx = new AudioContext({ latencyHint: "interactive" });
      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 2048;
      this.analyser.smoothingTimeConstant = 0.15;
      this.freq = new Uint8Array(this.analyser.frequencyBinCount);
      this.time = new Float32Array(this.analyser.fftSize);
      this.out = this.ctx.createGain();
      this.out.gain.value = this.volume;
      this.tap = this.ctx.createAnalyser(); this.tap.fftSize = 2048;
      this.out.connect(this.tap);
      this.out.connect(this.ctx.destination);
    }
  }
  private ensure() {
    if (!this.ctx) this.make();
    this.source?.disconnect();
    if (this.el) { this.el.pause(); this.el = null; }
    try { this.analyser!.disconnect(); } catch { /* not connected */ }
    if (this.ctx!.state !== "running") void this.ctx!.resume().catch(() => {});
    return this.ctx!;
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

  /** Play a song through the analyser. If the browser can't play the format
   * directly, decode it with Web Audio and replay it as WAV. */
  async useFile(file: Blob) {
    const ctx = this.ensure();
    let el: HTMLAudioElement;
    try {
      el = await loadable(URL.createObjectURL(file));
    } catch {
      const buf = await ctx.decodeAudioData(await file.arrayBuffer());
      el = await loadable(URL.createObjectURL(toWav(buf)));
    }
    el.loop = true;
    this.el = el;
    this.source = ctx.createMediaElementSource(el);
    // song -> analyser -> master gain -> speakers
    this.source.connect(this.analyser!);
    this.analyser!.connect(this.out!);
    el.muted = false; el.volume = 1;
    // resume() can stay pending forever without a user gesture; don't block on it.
    await Promise.race([ctx.resume().catch(() => {}), new Promise((r) => setTimeout(r, 400))]);
    await el.play();
  }

  read(now: number): AudioFrame {
    const out: AudioFrame = { bassRaw: 0, mid: 0, hi: 0, hiHit: false, beat: false, bass: 0, energy: 0, flux: 0, bpm: 0 };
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
    out.bassRaw = bass;
    // Mids (800 Hz–5 kHz): guitars, leads, distortion.
    const m0 = Math.round(800 / hz), m1 = Math.round(5000 / hz);
    let mid = 0;
    for (let i = m0; i < m1; i++) mid += this.freq[i]! / 255;
    mid /= Math.max(1, m1 - m0);
    this.midAvg += (mid - this.midAvg) * 0.005;
    // Absolute level matters too, so silence stays calm even after a long quiet stretch.
    out.mid = Math.min(1, Math.max(0, (mid - 0.05) * 2.2) * 0.6 + Math.min(1, mid / Math.max(0.03, this.midAvg * 1.5)) * 0.4 * Math.min(1, mid * 10));
    // Highs (5–16 kHz): hats, zaps, sizzle.
    const h0 = Math.round(5000 / hz), h1 = Math.min(this.freq.length - 1, Math.round(16000 / hz));
    let hi = 0;
    for (let i = h0; i < h1; i++) hi += this.freq[i]! / 255;
    hi /= Math.max(1, h1 - h0);
    this.hiAvg += (hi - this.hiAvg) * 0.01;
    out.hi = Math.min(1, hi / Math.max(0.02, this.hiAvg * 1.6));
    const hf = Math.max(0, hi - this.prevHi); this.prevHi = hi;
    const hh = this.hiFluxHist; hh.push(hf); if (hh.length > 60) hh.shift();
    const hm = hh.reduce((s, x) => s + x, 0) / hh.length;
    const hs = Math.sqrt(hh.reduce((s, x) => s + (x - hm) ** 2, 0) / hh.length);
    if (hh.length > 20 && hf > hm + 1.6 * hs && hf > 0.01 && now - this.lastHi > 0.06) { out.hiHit = true; this.lastHi = now; }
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

function loadable(url: string): Promise<HTMLAudioElement> {
  return new Promise((ok, bad) => {
    const el = new Audio();
    el.preload = "auto";
    const done = () => { el.oncanplay = el.onerror = null; };
    el.oncanplay = () => { done(); ok(el); };
    el.onerror = () => { done(); bad(new Error("format not playable")); };
    el.src = url;
    el.load();
  });
}

function toWav(b: AudioBuffer): Blob {
  const ch = Math.min(2, b.numberOfChannels), n = b.length, rate = b.sampleRate;
  const data = new DataView(new ArrayBuffer(44 + n * ch * 2));
  const w = (o: number, s: string) => { for (let i = 0; i < s.length; i++) data.setUint8(o + i, s.charCodeAt(i)); };
  w(0, "RIFF"); data.setUint32(4, 36 + n * ch * 2, true); w(8, "WAVE"); w(12, "fmt ");
  data.setUint32(16, 16, true); data.setUint16(20, 1, true); data.setUint16(22, ch, true);
  data.setUint32(24, rate, true); data.setUint32(28, rate * ch * 2, true); data.setUint16(32, ch * 2, true);
  data.setUint16(34, 16, true); w(36, "data"); data.setUint32(40, n * ch * 2, true);
  const chans = Array.from({ length: ch }, (_, i) => b.getChannelData(i));
  let o = 44;
  for (let i = 0; i < n; i++) for (let c = 0; c < ch; c++) { const v = Math.max(-1, Math.min(1, chans[c]![i]!)); data.setInt16(o, v < 0 ? v * 0x8000 : v * 0x7fff, true); o += 2; }
  return new Blob([data], { type: "audio/wav" });
}
