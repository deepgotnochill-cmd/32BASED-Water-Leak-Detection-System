/**
 * AquaNova Cinematic Director Engine
 * Synchronizes 8 neural baritone narration clips, Lyria documentary underscore
 * with automatic voice ducking, Web Audio ambient SFX, Catmull-Rom spline camera
 * motion, phrase-level subtitles, and the real AquaNova simulation engine.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.AquaNovaCinematic = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  const AUDIO_BASE = 'assets/audio/cinematic/';

  const SCENES = [
    {
      id: '01',
      title: 'The Invisible Problem',
      file: AUDIO_BASE + '01-invisible-problem.mp3',
      start: 0.0,
      end: 11.2,
      headline: 'THE WATER WE NEVER SEE.',
      subhead: '',
      badge: '',
      mode: 'city',
      overlay: 'droplet',
      cues: [
        [0.0, 3.8, 'Every day, we turn on a tap...'],
        [3.8, 6.4, 'and expect water to be there.'],
        [6.4, 10.7, 'But beneath our feet, a silent problem remains hidden.']
      ]
    },
    {
      id: '02',
      title: 'Beneath the Surface',
      file: AUDIO_BASE + '02-hidden-leak.mp3',
      start: 11.2,
      end: 24.8,
      headline: '',
      subhead: '',
      badge: 'Simulated underground cross-section',
      mode: 'city',
      overlay: 'none',
      cues: [
        [0.0, 3.6, 'An underground pipeline develops a small leak.'],
        [3.6, 5.4, 'No warning.'],
        [5.4, 7.6, 'No visible damage.'],
        [7.6, 13.2, 'Yet, minute after minute, valuable water continues to disappear.']
      ]
    },
    {
      id: '03',
      title: 'The Cost of Inaction',
      file: AUDIO_BASE + '03-environmental-impact.mp3',
      start: 24.8,
      end: 37.3,
      headline: '',
      subhead: '',
      badge: 'Illustrative projection assuming continuous leakage.',
      mode: 'city',
      overlay: 'counter',
      cues: [
        [0.0, 4.2, 'A leak of just ten litres per minute'],
        [4.2, 8.2, 'could waste more than five million litres of water in a single year.'],
        [8.2, 12.1, 'And the longer it remains undetected, the greater the loss.']
      ]
    },
    {
      id: '04',
      title: 'The AquaNova Reveal',
      file: AUDIO_BASE + '04-aquanova-reveal.mp3',
      start: 37.3,
      end: 45.8,
      headline: 'AQUANOVA',
      subhead: 'Intelligent Water Infrastructure · Every Drop Accounted For.',
      badge: '',
      mode: 'twin',
      overlay: 'reveal',
      cues: [
        [0.0, 4.1, 'What if our water infrastructure could tell us when something was wrong?'],
        [4.1, 6.0, 'Introducing...'],
        [6.0, 7.8, 'AquaNova.']
      ]
    },
    {
      id: '05',
      title: 'How AquaNova Works',
      file: AUDIO_BASE + '05-distributed-sensing.mp3',
      start: 45.8,
      end: 60.7,
      headline: '',
      subhead: '',
      badge: 'Proposed ESP32 Monitoring Architecture · Simulation-Driven Digital Twin',
      mode: 'twin',
      overlay: 'annotations',
      cues: [
        [0.0, 5.2, 'Using distributed flow and pressure measurements,'],
        [5.2, 8.8, 'AquaNova creates a digital representation of the pipeline.'],
        [8.8, 14.4, 'Each monitoring point provides data, helping the system understand how water moves through the network.']
      ]
    },
    {
      id: '06',
      title: 'Intelligent Leak Localization',
      file: AUDIO_BASE + '06-leak-intelligence.mp3',
      start: 60.7,
      end: 78.4,
      headline: '',
      subhead: '',
      badge: 'Independent Leak Intelligence Engine · Live Simulated Detection',
      mode: 'twin',
      overlay: 'telemetry',
      cues: [
        [0.0, 4.0, 'When water escapes, the measurements begin to change.'],
        [4.0, 9.2, 'AquaNova analyses these differences, filters temporary disturbances,'],
        [9.2, 13.0, 'and identifies the suspected pipeline segment...'],
        [13.0, 17.3, 'helping operators understand where to investigate.']
      ]
    },
    {
      id: '07',
      title: 'From Detection to Recovery',
      file: AUDIO_BASE + '07-recovery.mp3',
      start: 78.4,
      end: 88.9,
      headline: '',
      subhead: '',
      badge: 'Simulated Operator-Authorized Repair & Verification',
      mode: 'twin',
      overlay: 'recovery',
      cues: [
        [0.0, 4.2, 'With clearer information, maintenance teams could respond sooner,'],
        [4.2, 7.2, 'reduce avoidable water loss,'],
        [7.2, 10.1, 'and verify that normal conditions have returned.']
      ]
    },
    {
      id: '08',
      title: 'The Future of Water',
      file: AUDIO_BASE + '08-future-vision.mp3',
      start: 88.9,
      end: 103.68,
      headline: 'AQUANOVA',
      subhead: 'Every Drop Accounted For.',
      badge: 'Interactive Software Prototype',
      mode: 'city',
      overlay: 'finale',
      cues: [
        [0.0, 5.2, 'Because the future of water conservation is not only about how much we use.'],
        [5.2, 9.4, 'It is also about how much we can prevent from being lost.'],
        [9.4, 11.4, 'AquaNova.'],
        [11.4, 14.6, 'Every drop accounted for.']
      ]
    }
  ];

  const TOTAL_DURATION = 103.68;

  class CinematicDirector {
    constructor(hooks) {
      this.hooks = hooks; // { onSceneEnter, onTick, onFinish, onProgress, onError }
      this.active = false;
      this.paused = false;
      this.muted = false;
      this.volume = 0.88;
      this.subtitles = true;
      this.reducedMotion = false;
      this.sceneIdx = 0;
      this.elapsed = 0;
      this.sceneElapsed = 0;
      this.scoreAudio = null;
      this.voiceAudios = [];
      this.activeVoice = null;
      this.audioReady = false;
      this.audioCtx = null;
      this._rafId = null;
      this._lastPerf = 0;
      this._dropletPlayed = false;
      this._pulsePlayed = false;
    }

    async preload(onLoadProgress) {
      if (this.audioReady) {
        if (onLoadProgress) onLoadProgress(1, 1);
        return;
      }
      const total = SCENES.length + 1;
      let loaded = 0;
      const tick = () => {
        loaded++;
        if (onLoadProgress) onLoadProgress(loaded, total);
      };

      const loadOne = (src) => new Promise((resolve) => {
        const a = new Audio();
        a.preload = 'auto';
        a.crossOrigin = 'anonymous';
        const done = () => { a.oncanplaythrough = null; a.onerror = null; tick(); resolve(a); };
        a.oncanplaythrough = done;
        a.onerror = done;
        a.src = src;
        setTimeout(done, 4000);
      });

      this.scoreAudio = await loadOne(AUDIO_BASE + 'aquanova-score.mp3');
      this.scoreAudio.loop = false;
      this.voiceAudios = [];
      for (let i = 0; i < SCENES.length; i++) {
        const clip = await loadOne(SCENES[i].file);
        this.voiceAudios.push(clip);
      }
      this.audioReady = true;
    }

    _ensureAudioCtx() {
      try {
        if (!this.audioCtx && (window.AudioContext || window.webkitAudioContext)) {
          this.audioCtx = new (window.AudioContext || window.webkitAudioContext)();
        }
        if (this.audioCtx && this.audioCtx.state === 'suspended') {
          this.audioCtx.resume().catch(() => {});
        }
      } catch (e) {}
    }

    playSfx(type) {
      if (this.muted || !this.audioCtx) return;
      try {
        const ctx = this.audioCtx;
        const now = ctx.currentTime;
        if (type === 'droplet') {
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = 'sine';
          osc.frequency.setValueAtTime(620, now);
          osc.frequency.exponentialRampToValueAtTime(1180, now + 0.08);
          gain.gain.setValueAtTime(0.0001, now);
          gain.gain.linearRampToValueAtTime(0.14 * this.volume, now + 0.015);
          gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.34);
          osc.connect(gain); gain.connect(ctx.destination);
          osc.start(now); osc.stop(now + 0.36);
        } else if (type === 'reveal') {
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = 'triangle';
          osc.frequency.setValueAtTime(110, now);
          osc.frequency.exponentialRampToValueAtTime(220, now + 0.7);
          gain.gain.setValueAtTime(0.0001, now);
          gain.gain.linearRampToValueAtTime(0.09 * this.volume, now + 0.15);
          gain.gain.exponentialRampToValueAtTime(0.0001, now + 1.1);
          osc.connect(gain); gain.connect(ctx.destination);
          osc.start(now); osc.stop(now + 1.15);
        }
      } catch (e) {}
    }

    start(sceneIndex = 0) {
      this._ensureAudioCtx();
      this.stopAudioOnly();
      this.active = true;
      this.paused = false;
      this._dropletPlayed = false;
      this._pulsePlayed = false;
      this._enterScene(sceneIndex, true);
      if (this.scoreAudio) {
        try {
          this.scoreAudio.currentTime = Math.min(TOTAL_DURATION - 0.5, SCENES[sceneIndex].start);
          this.scoreAudio.volume = this.muted ? 0 : 0.24 * this.volume;
          this.scoreAudio.play().catch(() => {});
        } catch (e) {}
      }
      this._lastPerf = performance.now();
      this._cancelLoop();
      this._loop();
    }

    _enterScene(idx, fromStart = false) {
      this.sceneIdx = Math.max(0, Math.min(SCENES.length - 1, idx));
      const sc = SCENES[this.sceneIdx];
      this.elapsed = sc.start;
      this.sceneElapsed = 0;

      if (this.activeVoice) {
        try { this.activeVoice.pause(); this.activeVoice.currentTime = 0; } catch (e) {}
      }
      const clip = this.voiceAudios[this.sceneIdx];
      if (clip) {
        this.activeVoice = clip;
        try {
          clip.currentTime = 0;
          clip.volume = this.muted ? 0 : this.volume;
          if (!this.paused) clip.play().catch(() => {});
        } catch (e) {}
      }
      if (!fromStart && this.scoreAudio) {
        try {
          this.scoreAudio.currentTime = Math.min(TOTAL_DURATION - 0.5, sc.start);
          if (!this.paused) this.scoreAudio.play().catch(() => {});
        } catch (e) {}
      }
      if (sc.id === '01' && !this._dropletPlayed) {
        this._dropletPlayed = true;
        setTimeout(() => { if (this.active && !this.paused) this.playSfx('droplet'); }, 1200);
      }
      if (sc.id === '04' && !this._pulsePlayed) {
        this._pulsePlayed = true;
        this.playSfx('reveal');
      }
      if (this.hooks.onSceneEnter) this.hooks.onSceneEnter(sc, this.sceneIdx);
    }

    goToScene(idx) {
      if (!this.active) return;
      this._enterScene(idx, false);
    }

    togglePause() {
      if (!this.active) return this.paused;
      this.paused = !this.paused;
      if (this.paused) {
        try { if (this.activeVoice) this.activeVoice.pause(); } catch (e) {}
        try { if (this.scoreAudio) this.scoreAudio.pause(); } catch (e) {}
      } else {
        this._lastPerf = performance.now();
        try { if (this.activeVoice) this.activeVoice.play().catch(() => {}); } catch (e) {}
        try { if (this.scoreAudio) this.scoreAudio.play().catch(() => {}); } catch (e) {}
      }
      return this.paused;
    }

    setMuted(m) {
      this.muted = Boolean(m);
      if (this.activeVoice) this.activeVoice.volume = this.muted ? 0 : this.volume;
      if (this.scoreAudio) this.scoreAudio.volume = this.muted ? 0 : 0.2 * this.volume;
    }

    setVolume(v) {
      this.volume = Math.max(0, Math.min(1, v));
      if (!this.muted && this.activeVoice) this.activeVoice.volume = this.volume;
    }

    stopAudioOnly() {
      if (this.activeVoice) {
        try { this.activeVoice.pause(); this.activeVoice.currentTime = 0; } catch (e) {}
      }
      if (this.scoreAudio) {
        try { this.scoreAudio.pause(); this.scoreAudio.currentTime = 0; } catch (e) {}
      }
    }

    stop() {
      this.active = false;
      this.paused = false;
      this._cancelLoop();
      this.stopAudioOnly();
    }

    _cancelLoop() {
      if (this._rafId !== null) {
        cancelAnimationFrame(this._rafId);
        this._rafId = null;
      }
    }

    _loop() {
      if (!this.active) return;
      this._rafId = requestAnimationFrame(() => this._loop());
      const now = performance.now();
      const dt = Math.min(0.1, (now - this._lastPerf) / 1000);
      this._lastPerf = now;

      if (!this.paused) {
        const sc = SCENES[this.sceneIdx];
        // Primary clock: follow actual audio playback time if playing
        if (this.activeVoice && !this.activeVoice.paused && this.activeVoice.currentTime > 0 && !isNaN(this.activeVoice.currentTime)) {
          this.sceneElapsed = Math.max(this.sceneElapsed, this.activeVoice.currentTime);
        } else {
          this.sceneElapsed += dt;
        }
        this.elapsed = Math.min(TOTAL_DURATION, sc.start + this.sceneElapsed);

        // Automatic audio ducking for underscore
        if (this.scoreAudio && !this.muted) {
          const voicePlaying = this.activeVoice && !this.activeVoice.paused && !this.activeVoice.ended;
          const targetVol = (voicePlaying ? 0.17 : (sc.id === '04' || sc.id === '08' ? 0.36 : 0.25)) * this.volume;
          this.scoreAudio.volume += (targetVol - this.scoreAudio.volume) * 0.08;
        }

        // Advance scene when window ends
        const sceneDur = sc.end - sc.start;
        if (this.sceneElapsed >= sceneDur) {
          if (this.sceneIdx < SCENES.length - 1) {
            this._enterScene(this.sceneIdx + 1, true);
          } else {
            this.paused = true;
            if (this.hooks.onFinish) this.hooks.onFinish();
          }
        }
      }

      const sc = SCENES[this.sceneIdx];
      let activeCue = '';
      if (this.subtitles) {
        for (let i = 0; i < sc.cues.length; i++) {
          const [s0, s1, txt] = sc.cues[i];
          if (this.sceneElapsed >= s0 && this.sceneElapsed <= s1 + 0.3) {
            activeCue = txt;
            break;
          }
        }
      }

      if (this.hooks.onTick) {
        this.hooks.onTick({
          scene: sc,
          sceneIdx: this.sceneIdx,
          sceneElapsed: this.sceneElapsed,
          sceneProgress: Math.max(0, Math.min(1, this.sceneElapsed / (sc.end - sc.start))),
          totalElapsed: this.elapsed,
          totalProgress: Math.max(0, Math.min(1, this.elapsed / TOTAL_DURATION)),
          subtitle: activeCue,
          paused: this.paused
        });
      }
    }
  }

  return { CinematicDirector, SCENES, TOTAL_DURATION };
});
