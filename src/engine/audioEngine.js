/**
 * Procedural Real-Time Automotive & Tunnel Acoustic Engine (Web Audio API)
 * Zero external audio dependencies — synthesizes photorealistic audio in real time:
 *  - Toyota 2.4L Turbocharged I4 engine (layered harmonics + throttle filter + turbo whistle + shift pop)
 *  - Real-time Yamate Tunnel Convolver Reverb (synthesized concrete tunnel impulse response!)
 *  - Asphalt tire roar & aerodynamic wind noise across tall Alphard A-pillars
 *  - Signature Shuto viaduct expansion joint dual-axle "ba-dump" thump
 *  - Resonant tire slip squeal, guardrail metallic scrape/impact
 *  - Passing traffic Doppler whoosh, Japanese turn signal relay click, & dual-tone horn
 */

export class ShutoAudioEngine {
  constructor() {
    this.ctx = null;
    this.initialized = false;
    this.muted = false;
    this.masterVolume = 0.92;

    this.blinkerTimer = 0;
    this.blinkerPhase = false;
    this.hornActive = false;
    this.sirenActive = false;
    this.sirenPhase = 0;
    this.prevGear = 4;
    this._iosAudioEl = null;
  }

  /**
   * Unlocks Web Audio on iOS Safari / Android / Desktop & forces media playback channel
   * so sound plays cleanly even when iPhone is in Silent Mode (マナーモード)!
   */
  unlock() {
    try {
      if (typeof navigator !== 'undefined' && navigator.audioSession) {
        navigator.audioSession.type = 'playback';
      }
    } catch (_) {
      // Ignore on browsers without AudioSession API
    }

    // Play a tiny silent WAV via <audio> once on user gesture to switch iOS WebKit to Playback audio category
    if (!this._iosAudioEl && typeof Audio !== 'undefined') {
      try {
        const silentWav =
          'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA';
        const el = new Audio(silentWav);
        el.setAttribute('playsinline', '');
        el.loop = false;
        el.volume = 0.01;
        const p = el.play();
        if (p && typeof p.catch === 'function') p.catch(() => {});
        this._iosAudioEl = el;
      } catch (_) {}
    }

    if (this.ctx && this.ctx.state !== 'running') {
      this.ctx.resume().catch(() => {});
    }
  }

  init() {
    this.unlock();
    if (this.initialized) {
      return;
    }
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;

    this.ctx = new AudioCtx();
    const ctx = this.ctx;
    if (ctx.state !== 'running') {
      ctx.resume().catch(() => {});
    }

    // Master output + soft limiter compressor
    this.masterGain = ctx.createGain();
    this.masterGain.gain.value = this.muted ? 0.0 : this.masterVolume;

    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.value = -10;
    compressor.knee.value = 18;
    compressor.ratio.value = 4;
    compressor.attack.value = 0.005;
    compressor.release.value = 0.15;

    this.masterGain.connect(compressor);
    compressor.connect(ctx.destination);

    // Dry / Tunnel Reverb Bus (crossfaded dynamically by tunnelFactor!)
    this.dryBus = ctx.createGain();
    this.dryBus.gain.value = 1.0;
    this.dryBus.connect(this.masterGain);

    this.wetBus = ctx.createGain();
    this.wetBus.gain.value = 0.0;
    this.convolver = ctx.createConvolver();
    this.convolver.buffer = this._createTunnelImpulse(ctx, 1.55, 2.8);
    const reverbFilter = ctx.createBiquadFilter();
    reverbFilter.type = 'lowpass';
    reverbFilter.frequency.value = 2600;
    this.wetBus.connect(this.convolver);
    this.convolver.connect(reverbFilter);
    reverbFilter.connect(this.masterGain);

    // === 1. 2.4L Turbo I4 Engine Synthesizer (tuned with mid-range presence for iPhone speakers too!) ===
    this.engineGain = ctx.createGain();
    this.engineGain.gain.value = 0.24;

    this.engineShaper = ctx.createWaveShaper();
    this.engineShaper.curve = this._makeSoftClipCurve(2.6);

    this.engineFilter = ctx.createBiquadFilter();
    this.engineFilter.type = 'lowpass';
    this.engineFilter.frequency.value = 520;
    this.engineFilter.Q.value = 2.0;

    // 4-cylinder firing harmonics: sub-growl, fundamental (2x rev), 2nd harmonic (4x), intake bark (6x)
    this.engSub = ctx.createOscillator();
    this.engSub.type = 'triangle';
    this.engMain = ctx.createOscillator();
    this.engMain.type = 'sawtooth';
    this.engHarm = ctx.createOscillator();
    this.engHarm.type = 'sawtooth';
    this.engBark = ctx.createOscillator();
    this.engBark.type = 'sawtooth';

    this.engSubG = ctx.createGain();
    this.engSubG.gain.value = 0.36;
    this.engMainG = ctx.createGain();
    this.engMainG.gain.value = 0.42;
    this.engHarmG = ctx.createGain();
    this.engHarmG.gain.value = 0.28;
    this.engBarkG = ctx.createGain();
    this.engBarkG.gain.value = 0.20;

    this.engSub.connect(this.engSubG).connect(this.engineShaper);
    this.engMain.connect(this.engMainG).connect(this.engineShaper);
    this.engHarm.connect(this.engHarmG).connect(this.engineShaper);
    this.engBark.connect(this.engBarkG).connect(this.engineShaper);

    this.engineShaper.connect(this.engineFilter);
    this.engineFilter.connect(this.engineGain);
    this.engineGain.connect(this.dryBus);
    this.engineGain.connect(this.wetBus);

    this.engSub.start();
    this.engMain.start();
    this.engHarm.start();
    this.engBark.start();

    // Subtle Turbocharger Spool Whistle
    this.turboOsc = ctx.createOscillator();
    this.turboOsc.type = 'sine';
    this.turboOsc.frequency.value = 2200;
    this.turboGain = ctx.createGain();
    this.turboGain.gain.value = 0.0;
    this.turboOsc.connect(this.turboGain);
    this.turboGain.connect(this.dryBus);
    this.turboGain.connect(this.wetBus);
    this.turboOsc.start();

    // Shared looped pink noise buffer for road, wind, tire screech, and wall scrape
    const noiseBuf = this._createPinkNoiseBuffer(ctx, 3.0);

    // === 2. Asphalt Tire Roll Rumble ===
    this.roadNoise = ctx.createBufferSource();
    this.roadNoise.buffer = noiseBuf;
    this.roadNoise.loop = true;
    this.roadFilter = ctx.createBiquadFilter();
    this.roadFilter.type = 'bandpass';
    this.roadFilter.frequency.value = 180;
    this.roadFilter.Q.value = 0.7;
    this.roadGain = ctx.createGain();
    this.roadGain.gain.value = 0.0;
    this.roadNoise.connect(this.roadFilter).connect(this.roadGain);
    this.roadGain.connect(this.dryBus);
    this.roadGain.connect(this.wetBus);
    this.roadNoise.start();

    // === 3. High-Speed Aerodynamic Wind Shear ===
    this.windNoise = ctx.createBufferSource();
    this.windNoise.buffer = noiseBuf;
    this.windNoise.loop = true;
    this.windFilter = ctx.createBiquadFilter();
    this.windFilter.type = 'bandpass';
    this.windFilter.frequency.value = 750;
    this.windFilter.Q.value = 0.9;
    this.windGain = ctx.createGain();
    this.windGain.gain.value = 0.0;
    this.windNoise.connect(this.windFilter).connect(this.windGain).connect(this.dryBus);
    this.windNoise.start();

    // === 4. Tire Slip Squeal ===
    this.squealNoise = ctx.createBufferSource();
    this.squealNoise.buffer = noiseBuf;
    this.squealNoise.loop = true;
    this.squealFilter = ctx.createBiquadFilter();
    this.squealFilter.type = 'bandpass';
    this.squealFilter.frequency.value = 1380;
    this.squealFilter.Q.value = 11.0;
    this.squealGain = ctx.createGain();
    this.squealGain.gain.value = 0.0;
    this.squealNoise.connect(this.squealFilter).connect(this.squealGain);
    this.squealGain.connect(this.dryBus);
    this.squealGain.connect(this.wetBus);
    this.squealNoise.start();

    // === 5. Guardrail Scrape Noise ===
    this.scrapeNoise = ctx.createBufferSource();
    this.scrapeNoise.buffer = noiseBuf;
    this.scrapeNoise.loop = true;
    this.scrapeFilter = ctx.createBiquadFilter();
    this.scrapeFilter.type = 'bandpass';
    this.scrapeFilter.frequency.value = 920;
    this.scrapeFilter.Q.value = 2.5;
    this.scrapeGain = ctx.createGain();
    this.scrapeGain.gain.value = 0.0;
    this.scrapeNoise.connect(this.scrapeFilter).connect(this.scrapeGain);
    this.scrapeGain.connect(this.dryBus);
    this.scrapeGain.connect(this.wetBus);
    this.scrapeNoise.start();

    // === 6. Dual-Tone Japanese Car Horn (400 Hz + 500 Hz) ===
    this.horn1 = ctx.createOscillator();
    this.horn2 = ctx.createOscillator();
    this.horn1.type = 'sawtooth';
    this.horn2.type = 'sawtooth';
    this.horn1.frequency.value = 400;
    this.horn2.frequency.value = 500;
    const hornFilter = ctx.createBiquadFilter();
    hornFilter.type = 'lowpass';
    hornFilter.frequency.value = 1650;
    this.hornGain = ctx.createGain();
    this.hornGain.gain.value = 0.0;
    this.horn1.connect(hornFilter);
    this.horn2.connect(hornFilter);
    hornFilter.connect(this.hornGain);
    this.hornGain.connect(this.dryBus);
    this.hornGain.connect(this.wetBus);
    this.horn1.start();
    this.horn2.start();

    this.initialized = true;
  }

  _createPinkNoiseBuffer(ctx, seconds) {
    const len = Math.floor(ctx.sampleRate * seconds);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const out = buf.getChannelData(0);
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.99886 * b0 + white * 0.0555179;
      b1 = 0.99332 * b1 + white * 0.0750759;
      b2 = 0.96900 * b2 + white * 0.1538520;
      b3 = 0.86650 * b3 + white * 0.3104856;
      b4 = 0.55000 * b4 + white * 0.5329522;
      b5 = -0.7616 * b5 - white * 0.0168980;
      out[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.09;
      b6 = white * 0.115926;
    }
    return buf;
  }

  _createTunnelImpulse(ctx, duration, decay) {
    const sr = ctx.sampleRate;
    const len = Math.floor(sr * duration);
    const impulse = ctx.createBuffer(2, len, sr);
    for (let ch = 0; ch < 2; ch++) {
      const data = impulse.getChannelData(ch);
      for (let i = 0; i < len; i++) {
        const t = i / len;
        // Early discrete concrete wall slap-back reflections + diffuse tunnel tail
        let val = (Math.random() * 2 - 1) * Math.pow(1 - t, decay);
        if (i === Math.floor(sr * 0.018) || i === Math.floor(sr * 0.036) || i === Math.floor(sr * 0.058)) {
          val += (ch === 0 ? 0.65 : -0.65);
        }
        data[i] = val * 0.45;
      }
    }
    return impulse;
  }

  _makeSoftClipCurve(amount) {
    const n = 256;
    const curve = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const x = (i * 2) / n - 1;
      curve[i] = Math.tanh(x * amount);
    }
    return curve;
  }

  setMuted(m) {
    this.muted = m;
    if (!m) {
      if (!this.initialized) this.init();
      else this.unlock();
    }
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(m ? 0.0 : this.masterVolume, this.ctx.currentTime, 0.04);
    }
  }

  setHorn(active) {
    this.hornActive = active;
    if (this.hornGain && this.ctx) {
      this.hornGain.gain.setTargetAtTime(active ? 0.16 : 0.0, this.ctx.currentTime, 0.015);
    }
  }

  /**
   * Signature Shuto viaduct expansion joint "ba-dump" thump!
   */
  triggerExpansionJoint(intensity = 0.7) {
    if (!this.initialized || this.muted) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(76, now);
    osc.frequency.exponentialRampToValueAtTime(34, now + 0.085);
    g.gain.setValueAtTime(0.24 * intensity, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
    osc.connect(g).connect(this.dryBus);
    osc.start(now);
    osc.stop(now + 0.12);
  }

  /**
   * Metallic guardrail or traffic impact with speed-scaled metal crunch & glass shatter!
   */
  triggerImpact(intensity = 0.5) {
    this.triggerCrash(intensity, intensity > 0.55);
  }

  /**
   * Layered automotive crash synthesis: sub-bass chassis thump + metal crunch burst + glass shatter.
   */
  triggerCrash(intensity = 0.7, withGlass = true) {
    if (!this.initialized || this.muted || !this.ctx) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const lvl = Math.min(1.3, Math.max(0.15, intensity));

    // 1. Low chassis impact thump
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(135 + lvl * 35, now);
    osc.frequency.exponentialRampToValueAtTime(28, now + 0.18 + lvl * 0.14);
    g.gain.setValueAtTime(0.36 * lvl, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.22 + lvl * 0.18);
    osc.connect(g).connect(this.dryBus);
    g.connect(this.wetBus);
    osc.start(now);
    osc.stop(now + 0.42);

    // 2. Bandpass metallic sheet-metal crumple burst
    if (this.roadNoise?.buffer) {
      const nSrc = ctx.createBufferSource();
      nSrc.buffer = this.roadNoise.buffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(620 + lvl * 420, now);
      bp.frequency.exponentialRampToValueAtTime(190, now + 0.34);
      bp.Q.value = 1.4;
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(0.34 * lvl, now);
      ng.gain.exponentialRampToValueAtTime(0.001, now + 0.26 + lvl * 0.22);
      nSrc.connect(bp).connect(ng);
      ng.connect(this.dryBus);
      ng.connect(this.wetBus);
      nSrc.start(now);
      nSrc.stop(now + 0.52);

      // 3. High-frequency glass shatter / debris scatter on heavy crashes
      if (withGlass) {
        const gSrc = ctx.createBufferSource();
        gSrc.buffer = this.roadNoise.buffer;
        const hp = ctx.createBiquadFilter();
        hp.type = 'highpass';
        hp.frequency.setValueAtTime(3400, now);
        const gg = ctx.createGain();
        gg.gain.setValueAtTime(0.001, now);
        gg.gain.linearRampToValueAtTime(0.22 * lvl, now + 0.03);
        gg.gain.exponentialRampToValueAtTime(0.001, now + 0.48);
        gSrc.connect(hp).connect(gg);
        gg.connect(this.dryBus);
        gg.connect(this.wetBus);
        gSrc.start(now);
        gSrc.stop(now + 0.52);
      }
    }
  }

  /**
   * High-pitched panic tire screech when a retaliated aggressor loses steering control!
   */
  triggerPanicScreech(duration = 0.85) {
    if (!this.initialized || this.muted || !this.ctx) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    for (const f0 of [1380, 1890]) {
      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(f0, now);
      osc.frequency.linearRampToValueAtTime(f0 * 0.78, now + duration);
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = f0;
      bp.Q.value = 7.5;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(0.085, now + 0.06);
      g.gain.exponentialRampToValueAtTime(0.001, now + duration);
      osc.connect(bp).connect(g);
      g.connect(this.dryBus);
      g.connect(this.wetBus);
      osc.start(now);
      osc.stop(now + duration + 0.04);
    }
  }

  /**
   * Passing traffic Doppler air whoosh!
   */
  triggerPassingWhoosh(relativeSpeed = 15, tunnelFactor = 0) {
    if (!this.initialized || this.muted) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.roadNoise.buffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.Q.value = 1.8;
    filter.frequency.setValueAtTime(480 + relativeSpeed * 12, now);
    filter.frequency.exponentialRampToValueAtTime(140, now + 0.42);

    const g = ctx.createGain();
    const peak = Math.min(0.26, 0.06 + relativeSpeed * 0.008) * (1 + tunnelFactor * 0.45);
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(peak, now + 0.12);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.46);

    src.connect(filter).connect(g);
    g.connect(this.dryBus);
    g.connect(this.wetBus);
    src.start(now);
    src.stop(now + 0.5);
  }

  /**
   * Sharp impatient double-honk horn from rear tailgating aggressive vehicle!
   */
  triggerAggressorHorn(distance = 10) {
    if (!this.initialized || this.muted) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const vol = Math.min(0.16, 0.22 / Math.max(1.2, distance * 0.16));

    for (const [startOff, dur] of [[0.0, 0.16], [0.24, 0.30]]) {
      for (const freq of [460, 580]) {
        const osc = ctx.createOscillator();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(freq, now + startOff);
        const filt = ctx.createBiquadFilter();
        filt.type = 'lowpass';
        filt.frequency.value = 1850;
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.001, now + startOff);
        g.gain.linearRampToValueAtTime(vol, now + startOff + 0.015);
        g.gain.setValueAtTime(vol, now + startOff + dur - 0.03);
        g.gain.exponentialRampToValueAtTime(0.001, now + startOff + dur);
        osc.connect(filt).connect(g);
        g.connect(this.dryBus);
        g.connect(this.wetBus);
        osc.start(now + startOff);
        osc.stop(now + startOff + dur + 0.02);
      }
    }
  }

  /**
   * Crisp Toyota turn signal relay click.
   */
  _triggerBlinkerClick(high) {
    if (!this.initialized || this.muted) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'square';
    osc.frequency.setValueAtTime(high ? 1180 : 880, now);
    g.gain.setValueAtTime(0.045, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.018);
    osc.connect(g).connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.022);
  }

  setSiren(active) {
    this.sirenActive = !!active;
    if (this.sirenActive) this.unlock();
    if (!this.initialized || !this.sirenGain) return;
    const now = this.ctx.currentTime;
    if (!this.sirenActive) {
      this.sirenGain.gain.setTargetAtTime(0.0, now, 0.08);
    }
  }

  _ensureSirenNodes() {
    if (this.sirenOsc1 || !this.ctx) return;
    const ctx = this.ctx;

    // Authentic Japanese Police Patrol Car PATLITE wail (dual detuned horn oscillators + megaphone filter)
    this.sirenOsc1 = ctx.createOscillator();
    this.sirenOsc1.type = 'sawtooth';
    this.sirenOsc1.frequency.value = 780;

    this.sirenOsc2 = ctx.createOscillator();
    this.sirenOsc2.type = 'triangle';
    this.sirenOsc2.frequency.value = 786;

    const sirenMix = ctx.createGain();
    sirenMix.gain.value = 0.55;

    this.sirenFilter = ctx.createBiquadFilter();
    this.sirenFilter.type = 'bandpass';
    this.sirenFilter.frequency.value = 1150;
    this.sirenFilter.Q.value = 1.65;

    this.sirenGain = ctx.createGain();
    this.sirenGain.gain.value = 0.0;

    this.sirenOsc1.connect(sirenMix);
    this.sirenOsc2.connect(sirenMix);
    sirenMix.connect(this.sirenFilter);
    this.sirenFilter.connect(this.sirenGain);
    // Routed to BOTH dryBus and wetBus so Yamate Tunnel echoes dramatically!
    this.sirenGain.connect(this.dryBus);
    this.sirenGain.connect(this.wetBus);

    this.sirenOsc1.start();
    this.sirenOsc2.start();
  }

  /**
   * Continuous per-frame audio modulation tied directly to vehicle physics & tunnel state.
   */
  update(dt, physics, isCockpit = false) {
    if (!this.initialized || !this.ctx) return;
    const now = this.ctx.currentTime;
    const tFact = physics.roadFrame.tunnelFactor;
    const speedKmh = physics.speedKmh;

    // 1. Tunnel Reverb Crossfade (dramatic acoustic change inside Yamate Tunnel & Ohashi Spiral!)
    // Slightly quieter cabin isolation when in Cockpit View!
    const cabinMuffle = isCockpit ? 0.72 : 1.0;
    this.wetBus.gain.setTargetAtTime(tFact * 0.68 * cabinMuffle, now, 0.12);

    // 2. Engine Frequency & Load Filter
    const firingHz = Math.max(22, (physics.rpm / 60) * 2.0); // 4-cylinder firing frequency
    this.engSub.frequency.setTargetAtTime(firingHz * 0.5, now, 0.02);
    this.engMain.frequency.setTargetAtTime(firingHz, now, 0.02);
    this.engHarm.frequency.setTargetAtTime(firingHz * 2.0, now, 0.02);
    this.engBark.frequency.setTargetAtTime(firingHz * 3.0, now, 0.02);

    const load = physics.throttle;
    const cutoff = (isCockpit ? 380 : 480) + load * 980 + (physics.rpm / 6300) * 850;
    this.engineFilter.frequency.setTargetAtTime(cutoff, now, 0.04);

    const engVol = (0.19 + load * 0.20 + (physics.rpm / 6300) * 0.14) * cabinMuffle;
    this.engineGain.gain.setTargetAtTime(engVol, now, 0.04);

    // Turbo / Jet Overboost spool scream!
    const jetMult = physics.overboostActive ? 1.85 : 1.0;
    this.turboOsc.frequency.setTargetAtTime(1950 + physics.boost * 2600 + (physics.overboostActive ? 1200 : 0), now, 0.04);
    this.turboGain.gain.setTargetAtTime(physics.boost * 0.032 * jetMult * (isCockpit ? 0.65 : 1.0), now, 0.05);

    // 3. Asphalt Road Roll & Wind Shear
    const speedNorm = Math.min(1.5, speedKmh / 140);
    this.roadFilter.frequency.setTargetAtTime(220 + speedNorm * 320 + tFact * 140, now, 0.08);
    this.roadGain.gain.setTargetAtTime(Math.min(0.42, speedNorm * 0.30 * (1 + tFact * 0.40)), now, 0.08);

    const windAmt = Math.pow(Math.max(0, (speedKmh - 35) / 130), 1.7);
    this.windFilter.frequency.setTargetAtTime(480 + windAmt * 950, now, 0.1);
    this.windGain.gain.setTargetAtTime(Math.min(0.24, windAmt * 0.18 * (1 - tFact * 0.45)), now, 0.1);

    // 4. Tire Squeal & Wall Scrape
    this.squealFilter.frequency.setTargetAtTime(1240 + physics.slipIntensity * 320, now, 0.05);
    this.squealGain.gain.setTargetAtTime(physics.slipIntensity * 0.14, now, 0.04);
    this.scrapeGain.gain.setTargetAtTime(physics.wallScrape * 0.16, now, 0.04);

    // 4.5 Authentic Japanese Police Patrol Car Siren (ウ〜ウ〜 PATLITE sweep!)
    if (this.sirenActive) {
      this._ensureSirenNodes();
      // Classic 4.2s Japanese patrol wail (slightly faster urgency sweep above 180 km/h!)
      const sweepRate = speedKmh > 180 ? 2.05 : 1.48;
      this.sirenPhase += dt * sweepRate;
      // Smooth asymmetric rise & fall just like real Tokyo Metropolitan Police SAP-520 sirens!
      const wave = 0.5 - 0.5 * Math.cos(this.sirenPhase);
      const shaped = Math.pow(wave, 0.85);
      const freq = 690 + shaped * 310; // 690 Hz -> 1000 Hz authentic patrol tone
      this.sirenOsc1.frequency.setTargetAtTime(freq, now, 0.03);
      this.sirenOsc2.frequency.setTargetAtTime(freq * 1.006, now, 0.03);
      this.sirenFilter.frequency.setTargetAtTime(freq * 1.35, now, 0.04);
      const sirenVol = (isCockpit ? 0.13 : 0.21) * (1 + tFact * 0.22);
      this.sirenGain.gain.setTargetAtTime(sirenVol, now, 0.05);
    } else if (this.sirenGain) {
      this.sirenGain.gain.setTargetAtTime(0.0, now, 0.08);
    }

    // 5. One-Shot Physical Events
    if (physics.jointBumpFront) {
      this.triggerExpansionJoint(Math.min(1.0, speedKmh / 90));
    }
    if (physics.jointBumpRear) {
      this.triggerExpansionJoint(Math.min(0.85, (speedKmh / 90) * 0.82));
    }
    if (physics.wallImpactEvent > 0.05) {
      this.triggerImpact(physics.wallImpactEvent);
    }

    // 6. Blinker Relay Tick-Tock
    if (physics.blinker !== 0) {
      this.blinkerTimer += dt;
      if (this.blinkerTimer >= 0.38) {
        this.blinkerTimer = 0;
        this.blinkerPhase = !this.blinkerPhase;
        this._triggerBlinkerClick(this.blinkerPhase);
      }
    } else {
      this.blinkerTimer = 0.38;
      this.blinkerPhase = false;
    }

    this.prevGear = physics.gear;
  }
}
