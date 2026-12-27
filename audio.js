// Synthesized Web Audio industrial SFX engine — zero external audio files, safe autoplay unlock
export class SoundEngine {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this.noiseBuffer = null;
    try {
      this.muted = localStorage.getItem('tralich_muted') === '1';
    } catch (_) {}
  }

  unlock() {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      try {
        this.ctx = new AudioCtx();
        this._buildNoise();
      } catch (_) {
        this.ctx = null;
      }
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
  }

  _buildNoise() {
    if (!this.ctx) return;
    const len = this.ctx.sampleRate * 1.0;
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    this.noiseBuffer = buf;
  }

  toggleMute() {
    this.muted = !this.muted;
    try { localStorage.setItem('tralich_muted', this.muted ? '1' : '0'); } catch (_) {}
    return this.muted;
  }

  _env(gainNode, t0, peak, attack, decay) {
    const g = gainNode.gain;
    g.setValueAtTime(0.0001, t0);
    g.linearRampToValueAtTime(peak, t0 + attack);
    g.exponentialRampToValueAtTime(0.0001, t0 + attack + decay);
  }

  _tone(freqStart, freqEnd, dur, type = 'sawtooth', vol = 0.16, delay = 0) {
    if (this.muted || !this.ctx) return;
    const t0 = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(Math.max(20, freqStart), t0);
    if (freqEnd !== freqStart) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), t0 + dur);
    }
    this._env(gain, t0, vol, 0.008, dur);
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(t0);
    osc.stop(t0 + dur + 0.02);
  }

  _noise(dur, filterFreq, filterType = 'bandpass', vol = 0.2, delay = 0) {
    if (this.muted || !this.ctx || !this.noiseBuffer) return;
    const t0 = this.ctx.currentTime + delay;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filt = this.ctx.createBiquadFilter();
    filt.type = filterType;
    filt.frequency.setValueAtTime(filterFreq, t0);
    filt.Q.setValueAtTime(1.1, t0);
    const gain = this.ctx.createGain();
    this._env(gain, t0, vol, 0.005, dur);
    src.connect(filt);
    filt.connect(gain);
    gain.connect(this.ctx.destination);
    src.start(t0);
    src.stop(t0 + dur + 0.02);
  }

  playCarbine(overdrive = false) {
    this._tone(overdrive ? 320 : 220, 58, 0.09, 'square', overdrive ? 0.14 : 0.12);
    this._noise(0.08, overdrive ? 2400 : 1600, 'bandpass', 0.18);
  }

  playSlugCannon() {
    this._tone(135, 28, 0.34, 'sawtooth', 0.26);
    this._tone(520, 90, 0.16, 'triangle', 0.14);
    this._noise(0.26, 620, 'lowpass', 0.28);
  }

  playHit(crit = false) {
    if (crit) {
      this._tone(1480, 1980, 0.09, 'triangle', 0.16);
      this._tone(2100, 1600, 0.12, 'sine', 0.12, 0.03);
    } else {
      this._tone(920, 620, 0.045, 'triangle', 0.1);
    }
  }

  playExplosion(heavy = false) {
    this._tone(heavy ? 95 : 140, 22, heavy ? 0.48 : 0.28, 'sawtooth', heavy ? 0.26 : 0.18);
    this._noise(heavy ? 0.45 : 0.26, heavy ? 420 : 760, 'lowpass', heavy ? 0.3 : 0.22);
  }

  playReload() {
    this._noise(0.05, 1800, 'highpass', 0.11);
    this._tone(420, 620, 0.06, 'square', 0.08, 0.14);
    this._noise(0.06, 2400, 'bandpass', 0.12, 0.24);
  }

  playWeaponSwitch() {
    this._tone(340, 520, 0.07, 'triangle', 0.1);
    this._noise(0.04, 1400, 'bandpass', 0.08);
  }

  playEscortStrike() {
    // Deep Russian heavy-haul truck air horn + wailing escort siren
    this._tone(155, 152, 0.45, 'sawtooth', 0.24, 0);
    this._tone(196, 192, 0.45, 'sawtooth', 0.2, 0);
    this._tone(520, 880, 0.28, 'sine', 0.16, 0.22);
    this._tone(880, 540, 0.28, 'sine', 0.16, 0.48);
    this._tone(540, 920, 0.32, 'sine', 0.16, 0.74);
    this._noise(0.75, 500, 'lowpass', 0.18, 0.15);
  }

  playPickup(kind) {
    if (kind === 'overdrive') {
      this._tone(523, 659, 0.1, 'triangle', 0.14, 0);
      this._tone(659, 784, 0.1, 'triangle', 0.14, 0.09);
      this._tone(784, 1046, 0.18, 'triangle', 0.16, 0.18);
    } else if (kind === 'repair') {
      this._tone(440, 440, 0.08, 'square', 0.11, 0);
      this._tone(660, 660, 0.12, 'square', 0.11, 0.09);
    } else {
      this._tone(587, 880, 0.14, 'sine', 0.14, 0);
    }
  }

  playWaveClear() {
    this._tone(440, 554, 0.11, 'triangle', 0.14, 0);
    this._tone(554, 659, 0.11, 'triangle', 0.14, 0.1);
    this._tone(659, 880, 0.22, 'triangle', 0.16, 0.2);
  }

  playWaveAlert(boss = false) {
    const f = boss ? 210 : 310;
    this._tone(f, f * 0.85, 0.18, 'sawtooth', 0.14, 0);
    this._tone(f, f * 0.85, 0.18, 'sawtooth', 0.14, 0.22);
  }

  playHurt() {
    this._tone(150, 48, 0.14, 'sawtooth', 0.18);
    this._noise(0.1, 600, 'lowpass', 0.14);
  }

  playCargoHit() {
    this._tone(280, 180, 0.12, 'square', 0.12);
  }

  playUiClick() {
    this._tone(620, 740, 0.04, 'triangle', 0.08);
  }

  // Old-school 8-bit / chiptune retro arcade SFX for 2D РЕТРО mode
  playRetroBlaster(overdrive = false) {
    this._tone(overdrive ? 980 : 760, overdrive ? 420 : 260, 0.075, 'square', overdrive ? 0.13 : 0.11);
  }

  playRetroSlug() {
    this._tone(240, 52, 0.22, 'square', 0.18);
    this._tone(140, 34, 0.28, 'sawtooth', 0.16, 0.03);
  }

  playRetroExplosion(heavy = false) {
    this._tone(heavy ? 140 : 220, 28, heavy ? 0.36 : 0.22, 'square', heavy ? 0.18 : 0.13);
    this._noise(heavy ? 0.32 : 0.18, heavy ? 520 : 880, 'lowpass', heavy ? 0.22 : 0.15);
  }

  playRetroPickup() {
    this._tone(587, 587, 0.06, 'square', 0.11, 0);
    this._tone(880, 880, 0.06, 'square', 0.11, 0.06);
    this._tone(1174, 1174, 0.12, 'square', 0.13, 0.12);
  }

  playRetroEscort() {
    this._tone(165, 165, 0.35, 'square', 0.2, 0);
    this._tone(220, 220, 0.35, 'square', 0.16, 0);
    this._tone(440, 880, 0.16, 'square', 0.14, 0.18);
    this._tone(880, 440, 0.16, 'square', 0.14, 0.36);
    this._tone(440, 920, 0.22, 'square', 0.14, 0.54);
  }

  playRetroWave() {
    this._tone(392, 392, 0.08, 'square', 0.11, 0);
    this._tone(523, 523, 0.08, 'square', 0.11, 0.09);
    this._tone(659, 659, 0.08, 'square', 0.11, 0.18);
    this._tone(784, 784, 0.18, 'square', 0.13, 0.27);
  }
}
