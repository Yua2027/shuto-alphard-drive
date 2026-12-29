import * as THREE from 'three';

/**
 * Dynamic Controller for the Blender-authored 40-Series Toyota Alphard GLB:
 *  - Drives 2nd-order suspension roll, pitch (dive/squat), and heave on Body_Chassis
 *  - Steers front WheelHubs independently from rolling Wheel meshes
 *  - Rotates RHD Steering_Wheel inside the cabin for Cockpit POV
 *  - Dynamically animates Bi-Beam LED headlights, winged OLED brake lamps,
 *    sequential amber turn signals, reverse lamps, and real SpotLight headlight cones!
 *  - Supports live paint customization (Platinum White Pearl, Precious Black, Dark Silver)
 */

export const ALPHARD_PAINTS = {
  pearl: { labelJa: 'パール白', color: 0xf0f2f6, metalness: 0.22, roughness: 0.14, clearcoat: 1.0 },
  black: { labelJa: 'ブラック', color: 0x0b0c10, metalness: 0.35, roughness: 0.11, clearcoat: 1.0 },
  silver: { labelJa: 'シルバー', color: 0x8d95a0, metalness: 0.72, roughness: 0.18, clearcoat: 0.95 },
};

export class AlphardRig {
  constructor(scene, gltfScene) {
    this.root = new THREE.Group();
    this.scene = scene;

    // Inner alignment container for road banking + pitch + yaw
    this.model = gltfScene;
    this.root.add(this.model);
    this.scene.add(this.root);

    this.chassis = null;
    this.steeringWheel = null;
    this.hubs = {};
    this.wheels = {};
    this.baseHubY = {};

    this.mats = {
      paint: null,
      headlight: null,
      drl: null,
      tail: null,
      brake: null,
      turnL: null,
      turnR: null,
      reverse: null,
    };

    this._bindNodes();
    this._setupRealLights();
    this.setPaint('pearl');
  }

  _bindNodes() {
    this.model.traverse((obj) => {
      if (obj.isMesh) {
        obj.castShadow = true;
        obj.receiveShadow = true;
      }

      if (obj.name === 'Body_Chassis') this.chassis = obj;
      if (obj.name === 'Steering_Wheel') this.steeringWheel = obj;

      for (const code of ['FL', 'FR', 'RL', 'RR']) {
        if (obj.name === `WheelHub_${code}`) {
          this.hubs[code] = obj;
          this.baseHubY[code] = obj.position.y;
        }
        if (obj.name === `Wheel_${code}`) {
          this.wheels[code] = obj;
        }
      }

      if (obj.isMesh && obj.material) {
        const m = obj.material;
        const mn = m.name || '';
        if (mn === 'Alphard_PearlWhite') this.mats.paint = m;
        if (mn === 'Headlight_LED') this.mats.headlight = m;
        if (mn === 'DRL_LED') this.mats.drl = m;
        if (mn === 'Tail_LED') this.mats.tail = m;
        if (mn === 'Brake_LED') this.mats.brake = m;
        if (mn === 'TurnSignal_L_Mat') this.mats.turnL = m;
        if (mn === 'TurnSignal_R_Mat') this.mats.turnR = m;
        if (mn === 'Reverse_LED') this.mats.reverse = m;
      }
    });
  }

  _setupRealLights() {
    // Dual realistic Bi-Beam LED SpotLights projecting forward onto Yamate Tunnel & asphalt!
    this.headlightSpots = [];
    const targetParent = this.chassis || this.root;

    for (const side of [-0.66, 0.66]) {
      const spot = new THREE.SpotLight(0xf3f7ff, 0, 95, Math.PI * 0.24, 0.58, 1.35);
      spot.position.set(side, 0.94, -2.42);
      const target = new THREE.Object3D();
      target.position.set(side * 1.4, 0.22, -32.0);
      targetParent.add(spot);
      targetParent.add(target);
      spot.target = target;
      this.headlightSpots.push(spot);
    }

    // Rear subtle crimson brake bounce onto asphalt (only when braking!)
    this.brakeGlow = new THREE.PointLight(0xff1810, 0, 9, 2.2);
    this.brakeGlow.position.set(0, 0.58, 3.05);
    targetParent.add(this.brakeGlow);
  }

  setPaint(key) {
    const p = ALPHARD_PAINTS[key] || ALPHARD_PAINTS.pearl;
    if (this.mats.paint) {
      this.mats.paint.color.setHex(p.color);
      this.mats.paint.metalness = p.metalness;
      this.mats.paint.roughness = p.roughness;
      if ('clearcoat' in this.mats.paint) {
        this.mats.paint.clearcoat = p.clearcoat;
        this.mats.paint.clearcoatRoughness = 0.04;
      }
    }
  }

  /**
   * Synchronizes the 3D Blender Alphard rig with 120Hz vehicle physics & road orientation.
   */
  update(physics, timeSec, lightingPresetId) {
    const f = physics.roadFrame;

    // 1. Align root with 3D road deck surface normal + vehicle world yaw!
    const fwdWorld = new THREE.Vector3(-Math.sin(physics.yaw), 0, -Math.cos(physics.yaw));
    fwdWorld.addScaledVector(f.up, -fwdWorld.dot(f.up)).normalize();
    const rightWorld = new THREE.Vector3().crossVectors(fwdWorld, f.up).normalize();
    const upWorld = new THREE.Vector3().crossVectors(rightWorld, fwdWorld).normalize();

    const basis = new THREE.Matrix4().makeBasis(rightWorld, upWorld, fwdWorld.clone().negate());
    this.root.position.copy(physics.position);
    this.root.quaternion.setFromRotationMatrix(basis);

    // 2. Apply real physical suspension body roll, pitch (dive/squat), & heave to Body_Chassis!
    if (this.chassis) {
      this.chassis.position.y = physics.bodyHeave;
      this.chassis.rotation.x = physics.bodyPitch;
      this.chassis.rotation.z = -physics.bodyRoll;
    }

    // 3. Independent 4-wheel steering, spinning, and vertical bump jounce!
    const jounceMap = {
      FL: physics.wheelJounce.fl,
      FR: physics.wheelJounce.fr,
      RL: physics.wheelJounce.rl,
      RR: physics.wheelJounce.rr,
    };
    for (const code of ['FL', 'FR', 'RL', 'RR']) {
      const hub = this.hubs[code];
      const wheel = this.wheels[code];
      if (hub) {
        hub.position.y = (this.baseHubY[code] || 0.365) + jounceMap[code];
        if (code === 'FL' || code === 'FR') {
          hub.rotation.y = physics.steerAngle;
        }
      }
      if (wheel) {
        wheel.rotation.x = -physics.wheelSpin;
      }
    }

    // 4. Rotate RHD Cockpit Steering Wheel smoothly with driver steering input!
    if (this.steeringWheel) {
      this.steeringWheel.rotation.set(0.34, 0, physics.steeringWheelAngle);
    }

    // 5. Dynamic Automotive Lighting (Auto-Headlights in Yamate Tunnel, Brake Lamps, Sequential Blinkers!)
    const autoLights = physics.headlightsOn || f.tunnelFactor > 0.25 || lightingPresetId !== 'day';
    const hlIntensity = autoLights ? (physics.highBeam ? 130 : 82) : 0;
    const isDayOutside = lightingPresetId === 'day' && f.tunnelFactor < 0.25;

    for (const spot of this.headlightSpots) {
      spot.intensity = isDayOutside && !physics.highBeam ? hlIntensity * 0.25 : hlIntensity;
      spot.distance = physics.highBeam ? 145 : 95;
    }

    if (this.mats.headlight) {
      this.mats.headlight.emissiveIntensity = autoLights ? (physics.highBeam ? 11.0 : 7.5) : 0.35;
    }
    if (this.mats.drl) {
      this.mats.drl.emissiveIntensity = 4.2;
    }
    if (this.mats.tail) {
      this.mats.tail.emissiveIntensity = autoLights ? 2.8 : 0.7;
    }
    if (this.mats.brake) {
      this.mats.brake.emissiveIntensity = physics.brakeLightOn ? 8.5 : autoLights ? 1.1 : 0.15;
    }
    if (this.mats.reverse) {
      this.mats.reverse.emissiveIntensity = physics.reverseLightOn ? 6.5 : 0.08;
    }
    this.brakeGlow.intensity = physics.brakeLightOn ? 5.5 : 0.0;

    // Blinking turn signals (Z = left, X = right, H = hazard)
    const blinkOn = Math.floor(timeSec / 0.38) % 2 === 0;
    const leftOn = (physics.blinker === -1 || physics.blinker === 2) && blinkOn;
    const rightOn = (physics.blinker === 1 || physics.blinker === 2) && blinkOn;
    if (this.mats.turnL) this.mats.turnL.emissiveIntensity = leftOn ? 12.0 : 0.08;
    if (this.mats.turnR) this.mats.turnR.emissiveIntensity = rightOn ? 12.0 : 0.08;
  }

  /**
   * Computes world-space position & look target for each camera mode
   * (Chase, RHD Driver Cockpit POV, Hood, Bumper, Cinematic Orbit).
   */
  getCameraPose(mode, physics, timeSec, orbitAngle = 0) {
    const pos = new THREE.Vector3();
    const lookAt = new THREE.Vector3();
    const up = new THREE.Vector3(0, 1, 0);

    // Ensure matrixWorld is up to date
    this.root.updateMatrixWorld(true);
    const bodyRef = this.chassis || this.root;

    if (mode === 'cockpit') {
      // Authentic Japanese RHD Driver Eye Position (X = +0.43m Right, Y = 1.44m, Z = -0.08m in glTF!)
      pos.set(0.43, 1.43, -0.10).applyMatrix4(bodyRef.matrixWorld);
      lookAt.set(0.43, 1.32, -26.0).applyMatrix4(bodyRef.matrixWorld);
      up.set(0, 1, 0).transformDirection(bodyRef.matrixWorld);
    } else if (mode === 'hood') {
      pos.set(0.0, 1.46, -0.82).applyMatrix4(bodyRef.matrixWorld);
      lookAt.set(0.0, 1.24, -30.0).applyMatrix4(bodyRef.matrixWorld);
    } else if (mode === 'bumper') {
      pos.set(0.0, 0.72, -2.55).applyMatrix4(bodyRef.matrixWorld);
      lookAt.set(0.0, 0.78, -32.0).applyMatrix4(bodyRef.matrixWorld);
    } else if (mode === 'orbit') {
      const r = 7.4;
      const ox = Math.sin(orbitAngle) * r;
      const oz = Math.cos(orbitAngle) * r;
      pos.set(ox, 2.25, oz).applyMatrix4(this.root.matrixWorld);
      lookAt.set(0, 1.05, 0).applyMatrix4(this.root.matrixWorld);
    } else {
      // Default Photorealistic Chase Cam (low, wide-stance automotive photography angle!)
      const speedRatio = Math.min(1, physics.speedKmh / 180);
      const backDist = 6.35 + speedRatio * 0.95;
      const height = 2.18 - speedRatio * 0.14;
      // Subtle lateral swing following steering & yaw rate for exhilarating kinetic feel!
      const sideSwing = -physics.steerInput * 0.55 - physics.yawRate * 0.45;
      pos.set(sideSwing, height, backDist).applyMatrix4(this.root.matrixWorld);
      lookAt.set(0, 1.26, -12.0).applyMatrix4(this.root.matrixWorld);
    }

    return { pos, lookAt, up };
  }
}
