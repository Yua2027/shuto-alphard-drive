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
    this.cameraModeIdx = 0;
    this.timeIdx = 0; // Default: 深夜 Night (real-life nighttime Shuto Expressway!)
    this.paintIdx = 0;
    this.orbitAngle = 0.72;
    this.simTime = 0;

    // Input state
    this.keys = new Set();
    this.touchState = { left: false, right: false, gas: false, brake: false };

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

  _bindInputs() {
    window.addEventListener('keydown', (e) => {
      const code = e.code;
      this.keys.add(code);

      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(code)) {
        e.preventDefault();
      }

      if (!this.drivingStarted && (code === 'Enter' || code === 'Space')) {
        this.startDrive();
        return;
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

    // Auto-recover iOS Safari AudioContext if suspended/interrupted on any touch or click!
    const resumeAudioOnGesture = () => {
      if (this.drivingStarted && !this.audio.muted) {
        if (!this.audio.initialized) this.audio.init();
        else this.audio.unlock();
      }
    };
    window.addEventListener('pointerdown', resumeAudioOnGesture, { passive: true });
    window.addEventListener('touchend', resumeAudioOnGesture, { passive: true });

    const bindHold = (id, key) => {
      const el = document.getElementById(id);
      if (!el) return;
      const on = (ev) => { ev.preventDefault(); resumeAudioOnGesture(); this.touchState[key] = true; };
      const off = (ev) => { ev.preventDefault(); this.touchState[key] = false; };
      el.addEventListener('pointerdown', on);
      el.addEventListener('pointerup', off);
      el.addEventListener('pointerleave', off);
      el.addEventListener('pointercancel', off);
    };
    bindHold('touch-left', 'left');
    bindHold('touch-right', 'right');
    bindHold('touch-gas', 'gas');
    bindHold('touch-brake', 'brake');
  }

  /**
   * Toyota Teammate / LTA Steering-Only Auto-Drive Controller:
   *  - Tracks exact 3D Shuto spline curves & Ohashi JCT 2-turn spiral automatically
   *  - Allows smooth manual lane changes when player taps Left/Right (A/D or ◀/▶)
   *  - Gently evades slower cars or front brake-checkers directly blocking the lane!
   *  - NEVER overrides throttle or brake — speed stays 100% under player control!
   */
  _computeAutoSteer(dt, manualSteerBias, trafficVehicles) {
    const p = this.physics;
    const fNow = p.roadFrame;
    const maxSafeLat = fNow.halfWidth - 1.55;

    // Allow player to shift target lane smoothly left/right while Auto-Steer stays engaged
    if (Math.abs(manualSteerBias) > 0.05) {
      this.autoSteerLaneLat -= manualSteerBias * 3.4 * dt;
    }

    // Check for slower vehicle / front brake-checker directly blocking our lane ahead (< 34m)
    for (let i = 0; i < trafficVehicles.length; i++) {
      const tv = trafficVehicles[i];
      const gap = tv.s - p.s;
      if (gap > 4.5 && gap < 34.0 && Math.abs(tv.lateral - this.autoSteerLaneLat) < 2.35 && tv.speed < p.vLong + 2.0) {
        // Shift smoothly into whichever side has more open room
        const dodgeDir = this.autoSteerLaneLat >= 0 ? -1 : 1;
        this.autoSteerLaneLat += dodgeDir * 2.8 * dt;
        break;
      }
    }

    this.autoSteerLaneLat = THREE.MathUtils.clamp(this.autoSteerLaneLat, -maxSafeLat, maxSafeLat);

    // Lookahead Pure-Pursuit + Curvature Feedforward (handles Ohashi 96m spiral AND 180 km/h Bayshore!)
    const speedAbs = Math.max(4.0, Math.abs(p.vLong));
    const lookAhead = fNow.isSpiral
      ? THREE.MathUtils.clamp(8.0 + speedAbs * 0.25, 9.0, 22.0)
      : THREE.MathUtils.clamp(10.0 + speedAbs * 0.36, 12.0, 38.0);
    const fAhead = this.spline.getFrameAt(Math.min(this.spline.totalLength - 5, p.s + lookAhead));

    const targetPos = fAhead.position.clone().addScaledVector(fAhead.right, this.autoSteerLaneLat);
    const dx = targetPos.x - p.position.x;
    const dz = targetPos.z - p.position.z;
    const desiredYaw = Math.atan2(-dx, -dz);

    let yawErr = desiredYaw - p.yaw;
    while (yawErr > Math.PI) yawErr -= Math.PI * 2;
    while (yawErr < -Math.PI) yawErr += Math.PI * 2;

    // Speed-sensitive steering range inversion so LTA commands exact physical road-wheel angle!
    const speedSteerScale = Math.max(0.14, 1.0 / (1.0 + Math.pow(speedAbs / 24.0, 1.55)));
    const maxSteerNow = 0.56 * speedSteerScale;
    const curvFeed = Math.atan(3.0 * fNow.curvature) * 0.92;
    const desiredWheelAngle = yawErr * 1.18 + curvFeed;

    return THREE.MathUtils.clamp(desiredWheelAngle / Math.max(0.06, maxSteerNow), -1.0, 1.0);
  }

  _gatherControls(dt, trafficVehicles) {
    if (!this.drivingStarted) {
      const f = this.physics.roadFrame;
      const roadYaw = Math.atan2(-f.tangent.x, -f.tangent.z);
      let errYaw = roadYaw - this.physics.yaw;
      while (errYaw > Math.PI) errYaw -= Math.PI * 2;
      while (errYaw < -Math.PI) errYaw += Math.PI * 2;
      const latErr = 0.0 - this.physics.lateral;
      const steerAuto = THREE.MathUtils.clamp(errYaw * 1.8 - latErr * 0.14, -0.5, 0.5);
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

    // Auto-Steer mode: ONLY steering is automated; player keeps full gas/brake control!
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

    const speedFactor = Math.min(1, this.physics.speedKmh / 180);
    const accelFov = THREE.MathUtils.clamp(this.physics.accelLong * 0.45, -2.5, 3.8);
    const baseFov = mode === 'cockpit' ? 68 : mode === 'chase' ? 54 : 60;
    const targetFov = baseFov + speedFactor * (mode === 'cockpit' ? 6.5 : 11.5) + accelFov;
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

    const trafficArr = this.traffic ? this.traffic.vehicles : [];
    const controls = this._gatherControls(dt, trafficArr);
    this.physics.update(dt, controls, trafficArr);

    if (!this.drivingStarted && this.physics.s > 2200) {
      this.physics.resetAt(80, 0.0);
    }

    if (this.traffic) {
      this.traffic.update(dt, this.physics, this.drivingStarted ? this.audio : null, this.simTime);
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

    this.atmosphere.update(dt, this.physics, this.spline, this.bloomPass);
    this.world.update(this.simTime, this.atmosphere.currentPreset);

    this.audio.update(dt, this.physics, isCockpit);

    this._updateCamera(dt);
    this.hud.update(dt, this.physics, this.simTime, this.drivingStarted, this.autoSteer, this.traffic);

    this.composer.render();
  }
}

new ShutoAlphardApp();
