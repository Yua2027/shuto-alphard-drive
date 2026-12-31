import './style.css';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';

import { RouteSpline } from './world/routeSpline.js';
import { ShutoWorld } from './world/shutoWorld.js';
import { TrafficManager } from './world/trafficManager.js';
import { AlphardPhysics } from './engine/vehiclePhysics.js';
import { AlphardRig, ALPHARD_PAINTS } from './engine/alphardRig.js';
import { AtmosphereController } from './engine/atmosphere.js';
import { CinematicDashcamShader } from './engine/cinematicPass.js';
import { ShutoAudioEngine } from './engine/audioEngine.js';
import { CrashEffects } from './engine/crashEffects.js';
import { HudController } from './ui/hudController.js';

const BASE_URL = import.meta.env.BASE_URL;

const CAMERA_MODES = [
  { id: 'chase', labelJa: '後方' },
  { id: 'cockpit', labelJa: '運転席' },
  { id: 'hood', labelJa: 'ボンネット' },
  { id: 'bumper', labelJa: 'バンパー' },
  { id: 'orbit', labelJa: 'シネマ' },
];
const TIME_ORDER = ['night', 'dusk', 'day'];
const PAINT_ORDER = ['pearl', 'black', 'silver'];

class ShutoAlphardApp {
  constructor() {
    this.canvas = document.getElementById('sim-canvas');
    this.loadingFill = document.getElementById('loading-fill');

    this.drivingStarted = false;
    this.paused = false;
    this.autoSteer = false; // 自動運転モード（ハンドルのみ自動操作 / Toyota LTA）
    this.autoSteerLaneLat = 0.0;
    this.autoSteerGoalLat = 0.0;
    this.autoSteerDecisionTimer = 0.0;
    this.autoSteerSmooth = 0.0;
    this.cameraModeIdx = 0;
    this.timeIdx = 0; // Default: 深夜 Night
    this.paintIdx = 0;
    this.vehicleType = 'alphard'; // 'alphard' | 'patrol'
    this.sirenActive = false;
    this.orbitAngle = 0.72;
    this.simTime = 0;

    // Input & double-tap Jet Overboost + Retaliation state (multi-touch simultaneous!)
    this.keys = new Set();
    this.touchState = { left: false, right: false, gas: false, brake: false, retaliate: false };
    this.lastGasTapTime = 0;
    this.manualFlashTimer = 0;
    this.autoRetaliateFlashing = false;
    this.autoRetaliateHonkCooldown = 0;

    // Smoothed camera + physical expansion-joint jolt & crash shake impulse
    this.camPosSmooth = new THREE.Vector3();
    this.camLookSmooth = new THREE.Vector3();
    this.camInitialized = false;
    this.jointJolt = 0;
    this.jointJoltVel = 0;
    this.crashShake = 0;

    this._initRendererAndScene();
    this._bindInputs();
    this._loadAllAssets();
  }

  _initRendererAndScene() {
    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.88;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(56, window.innerWidth / window.innerHeight, 0.08, 4600);

    // Post-processing pipeline:
    //   1. RenderPass
    //   2. UnrealBloomPass (threshold >= 0.98, strength 0.39 -> delicate tail-lamp & streetlamp halo, zero blowout!)
    //   3. OutputPass (ACES Filmic tone mapping + sRGB conversion)
    //   4. CinematicDashcamShader (vignette + subtle film grain + Cockpit-POV wide-angle barrel & corner CA!)
    this.composer = new EffectComposer(this.renderer);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(window.innerWidth, window.innerHeight),
      0.39, // delicate realistic bloom
      0.36, // tight optical radius
      0.98  // high threshold prevents white/red blowout
    );
    this.composer.addPass(this.bloomPass);
    this.composer.addPass(new OutputPass());
    this.cinematicPass = new ShaderPass(CinematicDashcamShader);
    this.composer.addPass(this.cinematicPass);

    // Core world, physics, atmosphere, audio, crash FX, and HUD
    this.spline = new RouteSpline();
    this.atmosphere = new AtmosphereController(this.scene, this.renderer);
    this.world = new ShutoWorld(this.scene, this.spline, BASE_URL);
    this.physics = new AlphardPhysics(this.spline);
    this.audio = new ShutoAudioEngine();
    this.crashEffects = new CrashEffects(this.scene);
    this.hud = new HudController(this.spline);

    window.addEventListener('resize', () => this._onResize());
  }

  async _loadAllAssets() {
    const loader = new GLTFLoader();
    const assetList = [
      ['alphard', 'models/alphard.glb'],
      ['patrol', 'models/patrol_car.glb'],
      ['sedan', 'models/traffic_sedan.glb'],
      ['taxi', 'models/traffic_taxi.glb'],
      ['van', 'models/traffic_van.glb'],
      ['truck', 'models/traffic_truck.glb'],
      ['jetfan', 'models/prop_jetfan.glb'],
      ['streetlamp', 'models/prop_streetlamp.glb'],
      ['gantry', 'models/prop_gantry.glb'],
      ['crane', 'models/prop_crane.glb'],
      ['emergency', 'models/prop_emergency.glb'],
    ];

    const loaded = {};
    let doneCount = 0;

    await Promise.all(
      assetList.map(async ([key, relPath]) => {
        try {
          const gltf = await loader.loadAsync(`${BASE_URL}${relPath}`);
          loaded[key] = gltf.scene;
        } catch (err) {
          console.error(`Failed loading ${relPath}:`, err);
        } finally {
          doneCount++;
          if (this.loadingFill) {
            this.loadingFill.style.width = `${Math.round((doneCount / assetList.length) * 100)}%`;
          }
        }
      })
    );

    this.alphard = new AlphardRig(
      this.scene,
      loaded.alphard || new THREE.Group(),
      BASE_URL,
      loaded.patrol || null
    );
    this.setVehicleType(this.vehicleType);

    this.world.populateBlenderProps({
      jetfan: loaded.jetfan,
      streetlamp: loaded.streetlamp,
      gantry: loaded.gantry,
      crane: loaded.crane,
      emergency: loaded.emergency,
    });

    this.traffic = new TrafficManager(this.scene, this.spline, {
      sedan: loaded.sedan,
      taxi: loaded.taxi,
      van: loaded.van,
      truck: loaded.truck,
    });

    window.__shutoSim = this;

    document.getElementById('loading-screen')?.classList.add('hidden');
    document.getElementById('launch-overlay')?.classList.remove('hidden');

    this._lastFrame = performance.now();
    this._loop(this._lastFrame);
  }

  startDrive() {
    this.drivingStarted = true;
    this.audio.init();
    if (this.sirenActive && this.vehicleType === 'patrol') {
      this.audio.setSiren(true);
    }
    document.getElementById('launch-overlay')?.classList.add('hidden');
    document.getElementById('hud-root')?.classList.remove('hidden');
    this.hud.resetStats();
    this.hud.showSectionToast(this.spline.getSectionAt(this.physics.s));
    this.camInitialized = false;
  }

  jumpToSection(targetS) {
    const lat = targetS > 3050 && targetS < 7460 ? -2.0 : 0.0;
    this.physics.resetAt(targetS, lat);
    if (targetS >= 5950 && targetS <= 7400) {
      this.physics.vLong = 13.0;
      this.physics.gear = 3;
    } else {
      this.physics.vLong = 22.0;
      this.physics.gear = 5;
    }
    this.camInitialized = false;
    this.hud.showSectionToast(this.spline.getSectionAt(this.physics.s));
  }

  setVehicleType(type) {
    const next = type === 'patrol' ? 'patrol' : 'alphard';
    this.vehicleType = next;
    if (this.alphard) this.alphard.setVehicleType(next);

    // Turning off patrol siren automatically if switching back to Alphard
    if (next !== 'patrol' && this.sirenActive) {
      this.toggleSiren(false);
    }

    const isPatrol = next === 'patrol';
    document.querySelectorAll('#launch-vehicle-pills .pill').forEach((el) => {
      el.classList.toggle('active', el.dataset.vehicle === next);
    });
    const btnVeh = document.getElementById('btn-vehicle');
    if (btnVeh) {
      btnVeh.textContent = isPatrol ? '🚓 パトカー' : '🚐 アルファード';
      btnVeh.classList.toggle('active-patrol', isPatrol);
    }
    const mobVeh = document.getElementById('mob-btn-vehicle');
    if (mobVeh) {
      mobVeh.textContent = isPatrol ? '🚓 パトカー' : '🚐 アルファード';
      mobVeh.classList.toggle('active-patrol', isPatrol);
    }
    // Show Siren controls whenever driving the Police Patrol Car!
    document.getElementById('btn-siren')?.classList.toggle('hidden', !isPatrol);
    document.getElementById('mob-btn-siren')?.classList.toggle('hidden', !isPatrol);

    // Refresh paint label (パール白 vs 警視庁パンダ)
    this.setPaint(PAINT_ORDER[this.paintIdx]);
    this.camInitialized = false;
  }

  toggleSiren(forceVal = null) {
    if (this.vehicleType !== 'patrol') {
      this.sirenActive = false;
      this.audio.setSiren(false);
      return;
    }
    this.sirenActive = forceVal !== null ? !!forceVal : !this.sirenActive;
    if (this.drivingStarted && !this.audio.initialized && !this.audio.muted) {
      this.audio.init();
    }
    this.audio.setSiren(this.sirenActive);

    const btn = document.getElementById('btn-siren');
    if (btn) {
      btn.textContent = this.sirenActive ? '🚨 サイレン: ON' : '🚨 サイレン: OFF';
      btn.classList.toggle('active-siren', this.sirenActive);
    }
    const mobBtn = document.getElementById('mob-btn-siren');
    if (mobBtn) {
      mobBtn.textContent = this.sirenActive ? '🚨 吹鳴中' : '🚨 サイレン';
      mobBtn.classList.toggle('active-siren', this.sirenActive);
    }
  }

  setTimeOfDay(key) {
    const idx = TIME_ORDER.indexOf(key);
    if (idx >= 0) this.timeIdx = idx;
    const preset = this.atmosphere.applyPreset(TIME_ORDER[this.timeIdx]);
    const btn = document.getElementById('btn-time');
    if (btn) btn.textContent = preset.labelJa;
    document.querySelectorAll('#launch-time-pills .pill').forEach((el) => {
      el.classList.toggle('active', el.dataset.time === preset.id);
    });
  }

  setPaint(key) {
    const idx = PAINT_ORDER.indexOf(key);
    if (idx >= 0) this.paintIdx = idx;
    const pKey = PAINT_ORDER[this.paintIdx];
    if (this.alphard) this.alphard.setPaint(pKey);
    const btn = document.getElementById('btn-paint');
    const info = ALPHARD_PAINTS[pKey];
    if (btn) btn.textContent = this.vehicleType === 'patrol' ? info.patrolLabelJa : info.labelJa;
    document.querySelectorAll('#launch-paint-pills .pill').forEach((el) => {
      el.classList.toggle('active', el.dataset.paint === pKey);
    });
  }

  setCameraMode(modeId) {
    const idx = CAMERA_MODES.findIndex((m) => m.id === modeId);
    if (idx >= 0) this.cameraModeIdx = idx;
    const mode = CAMERA_MODES[this.cameraModeIdx];
    const btn = document.getElementById('btn-cam');
    if (btn) btn.textContent = `視点: ${mode.labelJa}`;
    const mobCam = document.getElementById('mob-btn-cam');
    if (mobCam) mobCam.textContent = `📷 ${mode.labelJa}`;
    // Automatically adapt HUD opacity & compactness in Driver Cockpit POV!
    document.body.classList.toggle('cockpit-mode', mode.id === 'cockpit');
    this.camInitialized = false;
  }

  toggleAutoSteer(forceVal = null) {
    this.autoSteer = forceVal !== null ? !!forceVal : !this.autoSteer;
    if (this.autoSteer) {
      const hw = this.physics.roadFrame.halfWidth;
      const curLat = THREE.MathUtils.clamp(this.physics.lateral, -(hw - 1.65), hw - 1.65);
      this.autoSteerLaneLat = curLat;
      this.autoSteerGoalLat = curLat;
      this.autoSteerDecisionTimer = 0;
    }
    const btn = document.getElementById('btn-autosteer');
    if (btn) {
      btn.textContent = this.autoSteer ? '自動操舵: ON' : '自動操舵: OFF';
      btn.classList.toggle('active-lta', this.autoSteer);
    }
    const mobAuto = document.getElementById('mob-btn-auto');
    if (mobAuto) {
      mobAuto.textContent = this.autoSteer ? '🤖 自動ON' : '🤖 自動OFF';
      mobAuto.classList.toggle('active-lta', this.autoSteer);
    }
  }

  _registerGasTap() {
    const now = performance.now();
    if (this.drivingStarted && now - this.lastGasTapTime < 380 && now - this.lastGasTapTime > 35) {
      // Double-tap ACCEL / W -> JET TAKEOFF OVERBOOST!
      this.physics.triggerOverboost();
      this.lastGasTapTime = 0;
    } else {
      this.lastGasTapTime = now;
    }
  }

  _bindInputs() {
    // === BULLETPROOF iOS SAFARI ANTI-ZOOM (blocks pinch-zoom & rapid double-tap zoom!) ===
    const blockZoom = (e) => e.preventDefault();
    document.addEventListener('gesturestart', blockZoom, { passive: false });
    document.addEventListener('gesturechange', blockZoom, { passive: false });
    document.addEventListener('gestureend', blockZoom, { passive: false });
    document.addEventListener(
      'touchmove',
      (e) => {
        if (e.touches && e.touches.length > 1) e.preventDefault();
      },
      { passive: false }
    );
    document.addEventListener('dblclick', blockZoom, { passive: false });

    window.addEventListener('keydown', (e) => {
      const code = e.code;
      const isFreshPress = !this.keys.has(code);
      this.keys.add(code);

      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(code)) {
        e.preventDefault();
      }

      if (!this.drivingStarted && (code === 'Enter' || code === 'Space')) {
        this.startDrive();
        return;
      }

      if (isFreshPress && (code === 'KeyW' || code === 'ArrowUp')) {
        this._registerGasTap();
      }

      if (code === 'KeyC') {
        this.cameraModeIdx = (this.cameraModeIdx + 1) % CAMERA_MODES.length;
        this.setCameraMode(CAMERA_MODES[this.cameraModeIdx].id);
      } else if (code === 'KeyG') {
        this.toggleAutoSteer();
      } else if (code === 'KeyE') {
        this.physics.shiftUp();
      } else if (code === 'KeyQ') {
        this.physics.shiftDown();
      } else if (code === 'KeyM') {
        const mode = this.physics.cycleDriveMode();
        const btn = document.getElementById('btn-mode');
        if (btn) btn.textContent = mode;
      } else if (code === 'KeyV') {
        this.physics.vscEnabled = !this.physics.vscEnabled;
      } else if (code === 'KeyL') {
        // Also counts as high-beam パッシング for retaliating against aggressors!
        this.manualFlashTimer = 0.65;
        if (!this.physics.headlightsOn) {
          this.physics.headlightsOn = true;
          this.physics.highBeam = false;
        } else if (!this.physics.highBeam) {
          this.physics.highBeam = true;
        } else {
          this.physics.headlightsOn = false;
          this.physics.highBeam = false;
        }
      } else if (code === 'KeyZ') {
        this.physics.blinker = this.physics.blinker === -1 ? 0 : -1;
      } else if (code === 'KeyX') {
        this.physics.blinker = this.physics.blinker === 1 ? 0 : 1;
      } else if (code === 'KeyH') {
        this.physics.blinker = this.physics.blinker === 2 ? 0 : 2;
      } else if (code === 'KeyF') {
        this.audio.setHorn(true);
      } else if (code === 'KeyJ') {
        if (this.vehicleType === 'patrol') this.toggleSiren();
      } else if (code === 'KeyB') {
        this.setVehicleType(this.vehicleType === 'patrol' ? 'alphard' : 'patrol');
      } else if (code === 'KeyT') {
        this.hud.toggleTelemetry();
      } else if (code === 'KeyP') {
        this.setPaused(!this.paused);
      } else if (code === 'KeyR') {
        this.physics.resetAt(this.physics.s, 0.0);
      }
    });

    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
      if (e.code === 'KeyF') {
        this.audio.setHorn(false);
      }
    });

    document.getElementById('btn-start-drive')?.addEventListener('click', () => this.startDrive());
    document.querySelectorAll('#launch-vehicle-pills .pill').forEach((btn) => {
      btn.addEventListener('click', () => this.setVehicleType(btn.dataset.vehicle));
    });
    document.querySelectorAll('#launch-time-pills .pill').forEach((btn) => {
      btn.addEventListener('click', () => this.setTimeOfDay(btn.dataset.time));
    });
    document.querySelectorAll('#launch-paint-pills .pill').forEach((btn) => {
      btn.addEventListener('click', () => this.setPaint(btn.dataset.paint));
    });

    const cycleCam = () => {
      this.cameraModeIdx = (this.cameraModeIdx + 1) % CAMERA_MODES.length;
      this.setCameraMode(CAMERA_MODES[this.cameraModeIdx].id);
    };
    const toggleVehicle = () => {
      this.setVehicleType(this.vehicleType === 'patrol' ? 'alphard' : 'patrol');
    };

    // Instant zero-delay tap helper for Mobile Ergonomic Quick-Action Dock (works WHILE holding ACCEL!)
    const bindInstantTap = (id, fn) => {
      const el = document.getElementById(id);
      if (!el) return;
      el.addEventListener(
        'touchstart',
        (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          el.classList.add('pressed');
          fn();
        },
        { passive: false }
      );
      const clearPress = () => el.classList.remove('pressed');
      el.addEventListener('touchend', clearPress, { passive: true });
      el.addEventListener('touchcancel', clearPress, { passive: true });
      el.addEventListener('click', (ev) => {
        ev.preventDefault();
        fn();
      });
    };

    document.getElementById('btn-vehicle')?.addEventListener('click', toggleVehicle);
    document.getElementById('btn-siren')?.addEventListener('click', () => this.toggleSiren());
    document.getElementById('btn-autosteer')?.addEventListener('click', () => this.toggleAutoSteer());
    document.getElementById('btn-cam')?.addEventListener('click', cycleCam);

    bindInstantTap('mob-btn-cam', cycleCam);
    bindInstantTap('mob-btn-auto', () => this.toggleAutoSteer());
    bindInstantTap('mob-btn-vehicle', toggleVehicle);
    bindInstantTap('mob-btn-siren', () => this.toggleSiren());

    document.getElementById('btn-time')?.addEventListener('click', () => {
      this.timeIdx = (this.timeIdx + 1) % TIME_ORDER.length;
      this.setTimeOfDay(TIME_ORDER[this.timeIdx]);
    });
    document.getElementById('btn-paint')?.addEventListener('click', () => {
      this.paintIdx = (this.paintIdx + 1) % PAINT_ORDER.length;
      this.setPaint(PAINT_ORDER[this.paintIdx]);
    });
    document.getElementById('btn-mode')?.addEventListener('click', () => {
      const mode = this.physics.cycleDriveMode();
      const btn = document.getElementById('btn-mode');
      if (btn) btn.textContent = mode;
    });
    document.getElementById('btn-telem')?.addEventListener('click', () => this.hud.toggleTelemetry());
    document.getElementById('btn-repair')?.addEventListener('click', () => {
      this.physics.repairDamage();
    });
    document.getElementById('btn-mute')?.addEventListener('click', (e) => {
      this.audio.setMuted(!this.audio.muted);
      e.currentTarget.textContent = this.audio.muted ? '音 OFF' : '音 ON';
    });

    document.querySelectorAll('.jump-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const s = parseFloat(btn.dataset.jump || '60');
        this.jumpToSection(s);
      });
    });

    document.getElementById('btn-restart-wangan')?.addEventListener('click', () => {
      this.hud.resetStats();
      this.jumpToSection(60);
    });
    document.getElementById('btn-continue-free')?.addEventListener('click', () => {
      document.getElementById('finish-overlay')?.classList.add('hidden');
    });

    const resumeAudioOnGesture = () => {
      if (this.drivingStarted && !this.audio.muted) {
        if (!this.audio.initialized) this.audio.init();
        else this.audio.unlock();
      }
    };
    window.addEventListener('pointerdown', resumeAudioOnGesture, { passive: true });
    window.addEventListener('touchend', resumeAudioOnGesture, { passive: true });

    /**
     * True Multi-Touch Simultaneous Button Handler:
     * Tracks every finger independently by touch.identifier so players can hold
     * ACCEL + 報復⚡ + ◀/▶ (or BRAKE + steer) simultaneously with zero zoom & zero drop!
     */
    const bindHold = (id, key, onPressExtra = null, onReleaseExtra = null) => {
      const el = document.getElementById(id);
      if (!el) return;
      const activeIds = new Set();

      const syncActive = (freshPress) => {
        const isNow = activeIds.size > 0;
        const was = this.touchState[key];
        this.touchState[key] = isNow;
        el.classList.toggle('pressed', isNow);
        if (isNow && (!was || freshPress)) {
          resumeAudioOnGesture();
          if (onPressExtra) onPressExtra();
        } else if (!isNow && was) {
          if (onReleaseExtra) onReleaseExtra();
        }
      };

      // Native Touch Events (iOS Safari / Android Chrome multi-finger!)
      el.addEventListener(
        'touchstart',
        (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          let added = false;
          for (let i = 0; i < ev.changedTouches.length; i++) {
            const tid = `t-${ev.changedTouches[i].identifier}`;
            if (!activeIds.has(tid)) {
              activeIds.add(tid);
              added = true;
            }
          }
          syncActive(added);
        },
        { passive: false }
      );
      el.addEventListener(
        'touchmove',
        (ev) => {
          ev.preventDefault();
        },
        { passive: false }
      );
      const onTouchEnd = (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        for (let i = 0; i < ev.changedTouches.length; i++) {
          activeIds.delete(`t-${ev.changedTouches[i].identifier}`);
        }
        syncActive(false);
      };
      el.addEventListener('touchend', onTouchEnd, { passive: false });
      el.addEventListener('touchcancel', onTouchEnd, { passive: false });

      // Desktop / non-touch pointer fallback (guarded so touch never double-fires!)
      el.addEventListener('pointerdown', (ev) => {
        if (ev.pointerType === 'touch') return;
        ev.preventDefault();
        const pid = `p-${ev.pointerId}`;
        const fresh = !activeIds.has(pid);
        activeIds.add(pid);
        syncActive(fresh);
      });
      const onPtrUp = (ev) => {
        if (ev.pointerType === 'touch') return;
        activeIds.delete(`p-${ev.pointerId}`);
        syncActive(false);
      };
      el.addEventListener('pointerup', onPtrUp);
      el.addEventListener('pointerleave', onPtrUp);
      el.addEventListener('pointercancel', onPtrUp);
    };

    bindHold('touch-left', 'left');
    bindHold('touch-right', 'right');
    bindHold('touch-gas', 'gas', () => this._registerGasTap());
    bindHold('touch-brake', 'brake');
    bindHold(
      'touch-retaliate',
      'retaliate',
      () => {
        this.manualFlashTimer = 0.85;
        this.audio.setHorn(true);
      },
      () => {
        this.audio.setHorn(false);
      }
    );
  }

  /**
   * Natural Human-Like Auto-Steer (LTA) with Smooth Car & Wall Avoidance:
   *  - Scans multi-lane openings well ahead (24m-96m) & avoids cars, tunnel wrecks, and barriers smoothly!
   *  - Feels natural & human (subtle organic lane drift, gentle inside-apex curve line, realistic lane-change tempo)
   *    rather than rigid robotic snapping!
   *  - ZERO snaking / zero wheel twitching on straights all the way to 320 km/h!
   *  - AUTOMATIC RETALIATION: Locks onto a provoked aggressor ahead to flash & honk them until they lose control,
   *    while keeping a safe bumper buffer so you avoid slamming into them!
   *  - NEVER overrides throttle or brake — player controls speed 100%!
   */
  _computeAutoSteer(dt, manualSteerBias, trafficVehicles) {
    const p = this.physics;
    const fNow = p.roadFrame;
    const speedAbs = Math.max(4.0, Math.abs(p.vLong));
    const maxSafeLat = Math.max(1.2, fNow.halfWidth - 1.68);

    this.autoRetaliateFlashing = false;
    this.autoRetaliateHonkCooldown = Math.max(0, this.autoRetaliateHonkCooldown - dt);
    this.autoSteerDecisionTimer = Math.max(0, this.autoSteerDecisionTimer - dt);

    const targetAgg = this.traffic ? this.traffic.retaliationTarget : null;

    // Smooth lookahead curvature preview (anticipates corners naturally before apex!)
    const lookS = Math.min(this.spline.totalLength - 5, p.s + Math.min(28, 7 + speedAbs * 0.20));
    const fCurve = this.spline.getFrameAt(lookS);
    const avgCurv = fNow.curvature * 0.62 + fCurve.curvature * 0.38;

    // 1. Decide target lane naturally (manual bias > siren road-following > car avoidance > auto-retaliation)
    let laneChangeSpeed = 2.6;
    const isSirenCruise = this.vehicleType === 'patrol' && this.sirenActive;

    if (Math.abs(manualSteerBias) > 0.05) {
      this.autoSteerGoalLat = THREE.MathUtils.clamp(
        this.autoSteerLaneLat - manualSteerBias * 3.8 * dt,
        -maxSafeLat,
        maxSafeLat
      );
      this.autoSteerLaneLat = this.autoSteerGoalLat;
    } else if (isSirenCruise) {
      // === PATROL SIREN ROAD-FOLLOWING MODE (道なりに沿って走行!) ===
      // All cars yield to the shoulders when siren is blaring -> glide cleanly along the open pursuit corridor!
      const corridorLat = fNow.halfWidth > 5.4 ? 0.95 : 0.72;
      let goal = THREE.MathUtils.clamp(corridorLat, -maxSafeLat, maxSafeLat);
      // Light safety nudge only if a yielding vehicle right ahead (< 26m) hasn't finished pulling completely off yet
      for (let i = 0; i < trafficVehicles.length; i++) {
        const tv = trafficVehicles[i];
        if (tv.phase === 'crash_fall' && (tv.fallY || 0) < -0.6) continue;
        const gap = tv.s - p.s;
        if (gap > 3.5 && gap < 26.0 && Math.abs(tv.lateral - goal) < 2.25) {
          goal = tv.lateral <= 0 ? Math.min(maxSafeLat, tv.lateral + 2.75) : Math.max(-maxSafeLat, tv.lateral - 2.75);
          laneChangeSpeed = 4.2;
          break;
        }
      }
      this.autoSteerGoalLat = THREE.MathUtils.clamp(goal, -maxSafeLat, maxSafeLat);
      const diffGoal = this.autoSteerGoalLat - this.autoSteerLaneLat;
      const maxStep = laneChangeSpeed * dt;
      this.autoSteerLaneLat += THREE.MathUtils.clamp(diffGoal, -maxStep, maxStep);
    } else {
      // Check immediate close-in hazard (< 24m ahead) so human reflex kicks in promptly if cut off
      let urgentThreat = false;
      const scanAhead = Math.min(96.0, 26.0 + speedAbs * 0.92);
      for (let i = 0; i < trafficVehicles.length; i++) {
        const tv = trafficVehicles[i];
        if (tv.phase === 'crash_fall' && (tv.fallY || 0) < -0.6) continue;
        const gap = tv.s - p.s;
        if (gap > 3.5 && gap < 24.0 && Math.abs(tv.lateral - this.autoSteerLaneLat) < 2.25 && tv.speed < speedAbs - 1.5) {
          urgentThreat = true;
          break;
        }
      }

      if (urgentThreat) laneChangeSpeed = 4.5;

      // Refresh natural lane choice on human glance cadence (~0.14s) or immediately on urgent cut-in
      if (this.autoSteerDecisionTimer <= 0 || urgentThreat) {
        this.autoSteerDecisionTimer = 0.14;

        // Build 5 natural candidate lateral paths across the expressway
        const candidates = [
          -maxSafeLat,
          -maxSafeLat * 0.48,
          0.0,
          maxSafeLat * 0.48,
          maxSafeLat,
        ];

        // Natural slight inside-apex preference on corners (like a real Shuto driver!)
        const naturalApexLat = THREE.MathUtils.clamp(-Math.sign(avgCurv) * Math.min(0.45, Math.abs(avgCurv) * 60), -maxSafeLat * 0.5, maxSafeLat * 0.5);

        // If auto-retaliating against a provoked aggressor ahead, bias toward their lane
        // unless closing right onto their bumper (< 9.5m), where we smoothly slip aside to avoid rear-ending!
        let desiredGoal = this.autoSteerGoalLat;
        let preferRetaliate = false;
        if (targetAgg && targetAgg.provoked) {
          const aggGap = targetAgg.s - p.s;
          if (aggGap > 9.5 && aggGap < 95.0) {
            preferRetaliate = true;
            desiredGoal = THREE.MathUtils.clamp(targetAgg.lateral, -maxSafeLat, maxSafeLat);
            candidates.push(desiredGoal);
          }
        }

        let bestLat = candidates[2];
        let bestCost = Infinity;

        for (let c = 0; c < candidates.length; c++) {
          const candLat = THREE.MathUtils.clamp(candidates[c], -maxSafeLat, maxSafeLat);
          // Slight hysteresis to stay in current lane + subtle natural curve apexing
          let cost = Math.abs(candLat - this.autoSteerLaneLat) * 0.38;
          cost += Math.abs(candLat - naturalApexLat) * 0.12;
          // Mild preference away from hugging the very edge wall unless dodging traffic
          const wallEdgeRatio = Math.abs(candLat) / Math.max(0.5, maxSafeLat);
          if (wallEdgeRatio > 0.85) cost += (wallEdgeRatio - 0.85) * 2.2;

          if (preferRetaliate) {
            cost += Math.abs(candLat - desiredGoal) * 1.15;
          }

          // Score clearance against ALL vehicles (ordinary traffic, wrecks, & aggressors!)
          for (let i = 0; i < trafficVehicles.length; i++) {
            const tv = trafficVehicles[i];
            if (tv.phase === 'crash_fall' && (tv.fallY || 0) < -0.6) continue;
            const gap = tv.s - p.s;
            if (gap < -7.5 || gap > scanAhead) continue;

            const latSep = Math.abs(tv.lateral - candLat);
            const carClearance = (tv.width || 1.9) * 0.5 + 1.48;
            if (latSep >= carClearance + 0.85) continue;

            // Blind-spot side protection (never swerve into a car right beside us!)
            if (gap > -6.5 && gap <= 8.5) {
              if (latSep < carClearance) {
                cost += 120.0 * (1.0 - latSep / carClearance);
              }
              continue;
            }

            // Ahead obstacle penalty scaled by closing speed & time-to-collision!
            const closing = Math.max(0.5, speedAbs - tv.speed);
            const isWreck = tv.phase === 'crash_tunnel';
            const isRetalTarget = preferRetaliate && tv === targetAgg && gap > 10.5;
            if (isRetalTarget) continue; // intentionally trailing provoked target safely!

            const ttc = gap / closing;
            const proximityWeight = Math.max(0, 1.0 - gap / scanAhead);
            const ttcWeight = ttc < 4.0 ? (4.0 - ttc) * 3.8 : 0.0;
            const latOverlap = Math.max(0, 1.0 - latSep / (carClearance + 0.55));
            const wreckMult = isWreck ? 2.6 : 1.0;

            cost += (proximityWeight * 9.0 + ttcWeight) * latOverlap * latOverlap * wreckMult;
          }

          if (cost < bestCost) {
            bestCost = cost;
            bestLat = candLat;
          }
        }

        this.autoSteerGoalLat = bestLat;
      }

      // Auto-retaliation high-beam flashing & horn when locked behind provoked aggressor!
      if (targetAgg && targetAgg.provoked) {
        const gap = targetAgg.s - p.s;
        if (gap > 5.0 && gap < 34.0 && Math.abs(targetAgg.lateral - p.lateral) < 2.8) {
          const flashCyc = (this.simTime * 1.0) % 0.65;
          this.autoRetaliateFlashing = flashCyc < 0.30;
          if (this.autoRetaliateHonkCooldown <= 0) {
            this.autoRetaliateHonkCooldown = 2.4;
            if (this.audio) this.audio.triggerAggressorHorn(6.0);
          }
        }
      }

      // Smoothly move lane target toward chosen opening at a natural human steering tempo
      const diffGoal = this.autoSteerGoalLat - this.autoSteerLaneLat;
      const maxStep = laneChangeSpeed * dt;
      this.autoSteerLaneLat += THREE.MathUtils.clamp(diffGoal, -maxStep, maxStep);
    }

    this.autoSteerLaneLat = THREE.MathUtils.clamp(this.autoSteerLaneLat, -maxSafeLat, maxSafeLat);

    // Subtle organic human hand-drift (±0.13m slow gentle sway when clear of walls -> natural, not robotic!)
    const wallMargin = Math.max(0, maxSafeLat - Math.abs(this.autoSteerLaneLat));
    const driftScale = Math.min(1.0, wallMargin / 0.8) * Math.min(1.0, speedAbs / 18.0);
    const humanDrift =
      (Math.sin(this.simTime * 0.43 + 0.6) * 0.085 + Math.sin(this.simTime * 0.19) * 0.055) * driftScale;
    const effectiveLaneTarget = THREE.MathUtils.clamp(this.autoSteerLaneLat + humanDrift, -maxSafeLat, maxSafeLat);

    // --- Critically-Damped Stanley + Yaw-Rate PD + Wall-Protection Controller ---
    const roadYaw = Math.atan2(-fNow.tangent.x, -fNow.tangent.z);
    let headingErr = roadYaw - p.yaw;
    while (headingErr > Math.PI) headingErr -= Math.PI * 2;
    while (headingErr < -Math.PI) headingErr += Math.PI * 2;

    // Cross-track error (+ extra gentle barrier-avoidance reflex if drifting close to walls in fast corners!)
    const latErr = p.lateral - effectiveLaneTarget;
    const distToWall = fNow.halfWidth - Math.abs(p.lateral);
    const wallPush = distToWall < 1.85 ? Math.sign(p.lateral) * (1.85 - distToWall) * 0.85 : 0.0;
    const crossTrackTerm = Math.atan2(1.48 * (latErr + wallPush), Math.max(10.0, speedAbs * 0.82));

    // Smooth lookahead curvature feedforward (turns smoothly before apex)
    const curvFeed = Math.atan(3.0 * avgCurv);

    // Derivative yaw-rate damping completely prevents steering overshoot & snaking!
    const desiredYawRate = speedAbs * avgCurv;
    const yawRateErr = p.yawRate - desiredYawRate;
    const dampTerm = -yawRateErr * 0.28;

    const desiredWheelAngle = headingErr * 0.74 + crossTrackTerm + curvFeed + dampTerm;

    // Invert exact vehicle speed-sensitive steering range
    const speedSteerScale = Math.max(0.08, 1.0 / (1.0 + Math.pow(speedAbs / 24.0, 1.55)));
    const maxSteerNow = 0.56 * speedSteerScale;
    let rawCmd = THREE.MathUtils.clamp(desiredWheelAngle / Math.max(0.04, maxSteerNow), -1.0, 1.0);

    if (Math.abs(rawCmd) < 0.008 && Math.abs(avgCurv) < 0.0005 && distToWall > 2.2) rawCmd = 0;
    this.autoSteerSmooth += (rawCmd - this.autoSteerSmooth) * Math.min(1, dt * 10.5);
    return this.autoSteerSmooth;
  }

  _gatherControls(dt, trafficVehicles) {
    if (!this.drivingStarted) {
      const f = this.physics.roadFrame;
      const roadYaw = Math.atan2(-f.tangent.x, -f.tangent.z);
      let errYaw = roadYaw - this.physics.yaw;
      while (errYaw > Math.PI) errYaw -= Math.PI * 2;
      while (errYaw < -Math.PI) errYaw += Math.PI * 2;
      const latErr = this.physics.lateral - 0.0;
      const steerAuto = THREE.MathUtils.clamp(errYaw * 0.85 + latErr * 0.12 - this.physics.yawRate * 0.25, -0.4, 0.4);
      return {
        throttle: this.physics.speedKmh < 68 ? 0.35 : 0.0,
        brake: this.physics.speedKmh > 78 ? 0.2 : 0.0,
        steer: steerAuto,
        handbrake: false,
        reverseHold: false,
      };
    }

    const gas = this.keys.has('KeyW') || this.keys.has('ArrowUp') || this.touchState.gas ? 1 : 0;
    const brake = this.keys.has('KeyS') || this.keys.has('ArrowDown') || this.touchState.brake ? 1 : 0;
    const left = this.keys.has('KeyA') || this.keys.has('ArrowLeft') || this.touchState.left ? 1 : 0;
    const right = this.keys.has('KeyD') || this.keys.has('ArrowRight') || this.touchState.right ? 1 : 0;
    const handbrake = this.keys.has('Space');
    const manualSteer = left - right;

    // Auto-Steer mode: ONLY steering is automated (plus auto-retaliation lock-on); player keeps full gas/brake!
    const steerOut = this.autoSteer
      ? this._computeAutoSteer(dt, manualSteer, trafficVehicles)
      : manualSteer;

    return {
      throttle: gas,
      brake,
      steer: steerOut,
      handbrake,
      reverseHold: brake > 0.5,
    };
  }

  _updateCamera(dt) {
    const mode = this.drivingStarted ? CAMERA_MODES[this.cameraModeIdx].id : 'orbit';
    if (mode === 'orbit') {
      this.orbitAngle += dt * (this.drivingStarted ? 0.35 : 0.22);
    }

    if (this.physics.jointBumpFront) {
      this.jointJoltVel += 0.38 * Math.min(1.0, this.physics.speedKmh / 85);
    }
    if (this.physics.jointBumpRear) {
      this.jointJoltVel += 0.26 * Math.min(1.0, this.physics.speedKmh / 85);
    }
    const joltAcc = -this.jointJolt * 180.0 - this.jointJoltVel * 19.0;
    this.jointJoltVel += joltAcc * dt;
    this.jointJolt += this.jointJoltVel * dt;

    const pose = this.alphard.getCameraPose(mode, this.physics, this.simTime, this.orbitAngle);

    if (!this.camInitialized || mode === 'cockpit' || mode === 'hood' || mode === 'bumper') {
      this.camPosSmooth.copy(pose.pos);
      this.camLookSmooth.copy(pose.lookAt);
      this.camInitialized = true;
    } else {
      const followPos = 1 - Math.exp(-dt * 12.5);
      const followLook = 1 - Math.exp(-dt * 16.0);
      this.camPosSmooth.lerp(pose.pos, followPos);
      this.camLookSmooth.lerp(pose.lookAt, followLook);
    }

    // Dynamic FOV up to 320 km/h + Jet Overboost warp stretch!
    const speedFactor = Math.min(1.0, this.physics.speedKmh / 300);
    const accelFov = THREE.MathUtils.clamp(this.physics.accelLong * 0.55, -2.5, 6.5);
    const boostFov = this.physics.overboostActive ? 5.5 : 0.0;
    const baseFov = mode === 'cockpit' ? 68 : mode === 'chase' ? 54 : 60;
    const targetFov = baseFov + speedFactor * (mode === 'cockpit' ? 8.5 : 14.5) + accelFov + boostFov;
    if (Math.abs(this.camera.fov - targetFov) > 0.04) {
      this.camera.fov += (targetFov - this.camera.fov) * Math.min(1, dt * 6.5);
      this.camera.updateProjectionMatrix();
    }

    this.crashShake *= Math.exp(-dt * 9.5);
    const shakeAmt = this.crashShake * (mode === 'cockpit' ? 0.14 : 0.22);
    const shakeX = Math.sin(this.simTime * 71.0) * shakeAmt;
    const shakeY = Math.cos(this.simTime * 89.0) * shakeAmt;

    this.camera.position.copy(this.camPosSmooth);
    this.camera.position.x += shakeX;
    this.camera.position.y += this.jointJolt * (mode === 'cockpit' ? 0.55 : 0.85) + shakeY;
    this.camera.up.copy(mode === 'cockpit' ? pose.up : THREE.Object3D.DEFAULT_UP);
    this.camera.lookAt(this.camLookSmooth);

    const isCockpit = mode === 'cockpit';
    this.cinematicPass.uniforms.uTime.value = this.simTime;
    const curMix = this.cinematicPass.uniforms.uCockpitMix.value;
    this.cinematicPass.uniforms.uCockpitMix.value += ((isCockpit ? 1.0 : 0.0) - curMix) * Math.min(1, dt * 10);
  }

  _onResize() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    this.composer.setSize(w, h);
  }

  setPaused(val) {
    this.paused = !!val;
    if (!this.paused) {
      this._lastFrame = performance.now();
      this._loop(this._lastFrame);
    }
  }

  _loop(now) {
    if (this.paused) return;
    requestAnimationFrame((t) => this._loop(t));
    const dt = Math.min(0.05, Math.max(0.001, (now - this._lastFrame) * 0.001));
    this._lastFrame = now;
    this.simTime += dt;

    this.manualFlashTimer = Math.max(0, this.manualFlashTimer - dt);

    const trafficArr = this.traffic ? this.traffic.vehicles : [];
    const controls = this._gatherControls(dt, trafficArr);
    this.physics.update(dt, controls, trafficArr);

    // Process real speed-based Alphard crash events (sparks, smoke, camera impact jolt, metallic crunch!)
    if (this.physics.impactQueue.length > 0) {
      for (let i = 0; i < this.physics.impactQueue.length; i++) {
        const imp = this.physics.impactQueue[i];
        const intensity = Math.min(1.25, 0.25 + imp.severity * 1.15);
        this.crashShake = Math.min(1.4, this.crashShake + intensity * 0.85);
        if (this.drivingStarted && this.audio) {
          this.audio.triggerCrash(intensity, imp.impactMs > 11.5);
        }
        if (this.crashEffects) {
          const sparkCount = Math.round(8 + imp.severity * 24);
          this.crashEffects.spawnSparks(imp.worldPoint, sparkCount, null, 0.75 + imp.severity * 0.9);
          if (imp.severity > 0.28) {
            this.crashEffects.spawnSmoke(imp.worldPoint, imp.severity > 0.62 ? 'dark' : 'steam', null, 0.8 + imp.severity * 0.7);
          }
        }
      }
      this.physics.impactQueue.length = 0;
    }

    if (!this.drivingStarted && this.physics.s > 2200) {
      this.physics.resetAt(80, 0.0);
    }

    // Visual, Siren, & AI retaliation flags (manual high-beam/horn OR Auto-Drive automatic retaliation!)
    const sirenOn = this.vehicleType === 'patrol' && this.sirenActive;
    const isFlashing = this.manualFlashTimer > 0 || this.touchState.retaliate || this.autoRetaliateFlashing;
    const isHonking = this.keys.has('KeyF') || this.touchState.retaliate || (this.autoSteer && this.autoRetaliateFlashing);

    // Temporarily pulse vehicle high beams when flashing for retaliation!
    const savedHighBeam = this.physics.highBeam;
    if (isFlashing) this.physics.highBeam = true;

    if (this.traffic) {
      this.traffic.update(
        dt,
        this.physics,
        this.drivingStarted ? this.audio : null,
        this.simTime,
        { flashing: isFlashing, honking: isHonking, siren: sirenOn },
        this.crashEffects
      );
    }

    const isCockpit = this.drivingStarted && CAMERA_MODES[this.cameraModeIdx].id === 'cockpit';
    const tailgateFlash = this.traffic ? this.traffic.tailgateFlashIntensity : 0;
    const frontBrakeGlow = this.traffic ? this.traffic.frontBrakeGlowIntensity : 0;

    this.alphard.update(
      this.physics,
      this.simTime,
      this.atmosphere.currentPreset.id,
      isCockpit,
      trafficArr,
      tailgateFlash,
      frontBrakeGlow,
      this.crashEffects,
      dt,
      sirenOn
    );
    this.physics.highBeam = savedHighBeam;

    if (this.crashEffects) this.crashEffects.update(dt);

    this.atmosphere.update(dt, this.physics, this.spline, this.bloomPass);
    this.world.update(this.simTime, this.atmosphere.currentPreset);

    this.audio.update(dt, this.physics, isCockpit);

    this._updateCamera(dt);
    this.hud.update(dt, this.physics, this.simTime, this.drivingStarted, this.autoSteer, this.traffic, sirenOn);

    this.composer.render();
  }
}

new ShutoAlphardApp();
