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
    this.autoSteerSmooth = 0.0;
    this.cameraModeIdx = 0;
    this.timeIdx = 0; // Default: 深夜 Night
    this.paintIdx = 0;
    this.orbitAngle = 0.72;
    this.simTime = 0;

    // Input & double-tap Jet Overboost + Retaliation state
    this.keys = new Set();
    this.touchState = { left: false, right: false, gas: false, brake: false, retaliate: false };
    this.lastGasTapTime = 0;
    this.manualFlashTimer = 0;
    this.autoRetaliateFlashing = false;
    this.autoRetaliateHonkCooldown = 0;

    // Smoothed camera + physical expansion-joint jolt impulse
    this.camPosSmooth = new THREE.Vector3();
    this.camLookSmooth = new THREE.Vector3();
    this.camInitialized = false;
    this.jointJolt = 0;
    this.jointJoltVel = 0;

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

    // Core world, physics, atmosphere, audio, and HUD
    this.spline = new RouteSpline();
    this.atmosphere = new AtmosphereController(this.scene, this.renderer);
    this.world = new ShutoWorld(this.scene, this.spline, BASE_URL);
    this.physics = new AlphardPhysics(this.spline);
    this.audio = new ShutoAudioEngine();
    this.hud = new HudController(this.spline);

    window.addEventListener('resize', () => this._onResize());
  }

  async _loadAllAssets() {
    const loader = new GLTFLoader();
    const assetList = [
      ['alphard', 'models/alphard.glb'],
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

    this.alphard = new AlphardRig(this.scene, loaded.alphard || new THREE.Group(), BASE_URL);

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
    if (btn) btn.textContent = ALPHARD_PAINTS[pKey].labelJa;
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
    // Automatically adapt HUD opacity & compactness in Driver Cockpit POV!
    document.body.classList.toggle('cockpit-mode', mode.id === 'cockpit');
    this.camInitialized = false;
  }

  toggleAutoSteer(forceVal = null) {
    this.autoSteer = forceVal !== null ? !!forceVal : !this.autoSteer;
    if (this.autoSteer) {
      // Lock cleanly onto the player's current lateral lane position!
      const hw = this.physics.roadFrame.halfWidth;
      this.autoSteerLaneLat = THREE.MathUtils.clamp(this.physics.lateral, -(hw - 1.5), hw - 1.5);
    }
    const btn = document.getElementById('btn-autosteer');
    if (btn) {
      btn.textContent = this.autoSteer ? '自動操舵: ON' : '自動操舵: OFF';
      btn.classList.toggle('active-lta', this.autoSteer);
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
    document.querySelectorAll('#launch-time-pills .pill').forEach((btn) => {
      btn.addEventListener('click', () => this.setTimeOfDay(btn.dataset.time));
    });
    document.querySelectorAll('#launch-paint-pills .pill').forEach((btn) => {
      btn.addEventListener('click', () => this.setPaint(btn.dataset.paint));
    });

    document.getElementById('btn-autosteer')?.addEventListener('click', () => this.toggleAutoSteer());
    document.getElementById('btn-cam')?.addEventListener('click', () => {
      this.cameraModeIdx = (this.cameraModeIdx + 1) % CAMERA_MODES.length;
      this.setCameraMode(CAMERA_MODES[this.cameraModeIdx].id);
    });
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

    const bindHold = (id, key, onPressExtra = null, onReleaseExtra = null) => {
      const el = document.getElementById(id);
      if (!el) return;
      const on = (ev) => {
        ev.preventDefault();
        resumeAudioOnGesture();
        this.touchState[key] = true;
        if (onPressExtra) onPressExtra();
      };
      const off = (ev) => {
        ev.preventDefault();
        this.touchState[key] = false;
        if (onReleaseExtra) onReleaseExtra();
      };
      el.addEventListener('pointerdown', on);
      el.addEventListener('pointerup', off);
      el.addEventListener('pointerleave', off);
      el.addEventListener('pointercancel', off);
      // Prevent iOS Safari rapid double-tap zoom directly on touch buttons!
      el.addEventListener('touchstart', (e) => e.preventDefault(), { passive: false });
    };
    bindHold('touch-left', 'left');
    bindHold('touch-right', 'right');
    bindHold('touch-gas', 'gas', () => this._registerGasTap());
    bindHold('touch-brake', 'brake');
    bindHold(
      'touch-retaliate',
      'retaliate',
      () => {
        this.manualFlashTimer = 0.8;
        this.audio.setHorn(true);
      },
      () => {
        this.audio.setHorn(false);
      }
    );
  }

  /**
   * Critically-Damped Stanley + PD + Ackermann Feedforward Auto-Steer (LTA):
   *  - ZERO snaking / zero wheel twitching on straights all the way to 320 km/h!
   *  - Silky single-sweep cornering through Oi JCT, Yamate Tunnel, & Ohashi JCT spiral
   *  - AUTOMATIC RETALIATION: When a provoked aggressor is ahead, smoothly locks onto their lane,
   *    auto-flashes high beams (パッシング) & honks until they surrender with apology hazards!
   *  - NEVER overrides throttle or brake — player controls speed 100%!
   */
  _computeAutoSteer(dt, manualSteerBias, trafficVehicles) {
    const p = this.physics;
    const fNow = p.roadFrame;
    const maxSafeLat = fNow.halfWidth - 1.55;

    this.autoRetaliateFlashing = false;
    this.autoRetaliateHonkCooldown = Math.max(0, this.autoRetaliateHonkCooldown - dt);

    const targetAgg = this.traffic ? this.traffic.retaliationTarget : null;

    if (Math.abs(manualSteerBias) > 0.05) {
      // Player manual lane-change nudge always takes priority
      this.autoSteerLaneLat -= manualSteerBias * 3.4 * dt;
    } else if (targetAgg && targetAgg.provoked) {
      // === AUTOMATIC RETALIATION (自動煽り返し・報復追尾!) ===
      // Smoothly lock onto the provoked aggressor's lane so you sit squarely behind their bumper!
      const aggLat = THREE.MathUtils.clamp(targetAgg.lateral, -maxSafeLat, maxSafeLat);
      this.autoSteerLaneLat += (aggLat - this.autoSteerLaneLat) * Math.min(1, dt * 3.6);

      const gap = targetAgg.s - p.s;
      if (gap > 5.0 && gap < 34.0 && Math.abs(targetAgg.lateral - p.lateral) < 2.8) {
        // Rapid automatic high-beam パッシング!
        const flashCyc = (this.simTime * 1.0) % 0.65;
        this.autoRetaliateFlashing = flashCyc < 0.30;
        // Periodic automatic horn blast to force surrender!
        if (this.autoRetaliateHonkCooldown <= 0) {
          this.autoRetaliateHonkCooldown = 2.4;
          if (this.audio) this.audio.triggerAggressorHorn(6.0);
        }
      }
    } else {
      // Gentle obstacle avoidance for ordinary slower traffic ahead
      for (let i = 0; i < trafficVehicles.length; i++) {
        const tv = trafficVehicles[i];
        if (tv.role !== 'normal') continue;
        const gap = tv.s - p.s;
        if (gap > 5.0 && gap < 36.0 && Math.abs(tv.lateral - this.autoSteerLaneLat) < 2.25 && tv.speed < p.vLong + 1.5) {
          const dodgeDir = this.autoSteerLaneLat >= 0 ? -1 : 1;
          this.autoSteerLaneLat += dodgeDir * 2.4 * dt;
          break;
        }
      }
    }

    this.autoSteerLaneLat = THREE.MathUtils.clamp(this.autoSteerLaneLat, -maxSafeLat, maxSafeLat);

    // --- Critically-Damped Stanley + Yaw-Rate PD Controller (ZERO SNAKING AT 320 km/h!) ---
    const speedAbs = Math.max(4.0, Math.abs(p.vLong));
    const roadYaw = Math.atan2(-fNow.tangent.x, -fNow.tangent.z);
    let headingErr = roadYaw - p.yaw;
    while (headingErr > Math.PI) headingErr -= Math.PI * 2;
    while (headingErr < -Math.PI) headingErr += Math.PI * 2;

    // Cross-track error (lateral > target -> car is too far RIGHT -> steer LEFT (+))
    const latErr = p.lateral - this.autoSteerLaneLat;
    const crossTrackTerm = Math.atan2(1.45 * latErr, Math.max(10.0, speedAbs * 0.85));

    // Smooth lookahead curvature feedforward (12m ahead so wheel turns smoothly BEFORE apex!)
    const fCurve = this.spline.getFrameAt(Math.min(this.spline.totalLength - 5, p.s + Math.min(24, 6 + speedAbs * 0.18)));
    const avgCurv = fNow.curvature * 0.65 + fCurve.curvature * 0.35;
    const curvFeed = Math.atan(3.0 * avgCurv);

    // Derivative yaw-rate damping completely kills steering overshoot & snaking!
    const desiredYawRate = speedAbs * avgCurv;
    const yawRateErr = p.yawRate - desiredYawRate;
    const dampTerm = -yawRateErr * 0.28;

    const desiredWheelAngle = headingErr * 0.72 + crossTrackTerm + curvFeed + dampTerm;

    // Invert exact vehicle speed-sensitive steering range
    const speedSteerScale = Math.max(0.08, 1.0 / (1.0 + Math.pow(speedAbs / 24.0, 1.55)));
    const maxSteerNow = 0.56 * speedSteerScale;
    let rawCmd = THREE.MathUtils.clamp(desiredWheelAngle / Math.max(0.04, maxSteerNow), -1.0, 1.0);

    // Subtle deadband + smooth low-pass filter so wheel stays razor-steady on straights!
    if (Math.abs(rawCmd) < 0.008 && Math.abs(avgCurv) < 0.0005) rawCmd = 0;
    this.autoSteerSmooth += (rawCmd - this.autoSteerSmooth) * Math.min(1, dt * 11.0);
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

    this.camera.position.copy(this.camPosSmooth);
    this.camera.position.y += this.jointJolt * (mode === 'cockpit' ? 0.55 : 0.85);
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

    if (!this.drivingStarted && this.physics.s > 2200) {
      this.physics.resetAt(80, 0.0);
    }

    // Visual & AI retaliation flags (manual high-beam/horn OR Auto-Drive automatic retaliation!)
    const isFlashing = this.manualFlashTimer > 0 || this.touchState.retaliate || this.autoRetaliateFlashing;
    const isHonking = this.keys.has('KeyF') || this.touchState.retaliate || (this.autoSteer && this.autoRetaliateFlashing);

    // Temporarily pulse Alphard's actual high beams when flashing for retaliation!
    const savedHighBeam = this.physics.highBeam;
    if (isFlashing) this.physics.highBeam = true;

    if (this.traffic) {
      this.traffic.update(dt, this.physics, this.drivingStarted ? this.audio : null, this.simTime, {
        flashing: isFlashing,
        honking: isHonking,
      });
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
      frontBrakeGlow
    );
    this.physics.highBeam = savedHighBeam;

    this.atmosphere.update(dt, this.physics, this.spline, this.bloomPass);
    this.world.update(this.simTime, this.atmosphere.currentPreset);

    this.audio.update(dt, this.physics, isCockpit);

    this._updateCamera(dt);
    this.hud.update(dt, this.physics, this.simTime, this.drivingStarted, this.autoSteer, this.traffic);

    this.composer.render();
  }
}

new ShutoAlphardApp();
