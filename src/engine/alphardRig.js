import * as THREE from 'three';
import {
  createBokehMirrorMaterial,
  createWindshieldOpticalMaterial,
  createNightNaviTexture,
  createNightClusterTexture,
} from './cockpitShaders.js';

/**
 * Dynamic Controller for the Photorealistic 40-Series Toyota Alphard GLB:
 *  - Upgrades exterior paint to MeshPhysicalMaterial (clearcoat: 1.0, clearcoatRoughness: 0.06)
 *    & privacy glass to deep smoked high-reflection physical glass!
 *  - Applies fine synthetic leather grain normal map (シボ感) to matte dashboard & steering grips
 *  - Drives lightweight procedural nighttime bokeh shaders on all 3 mirrors (L / R / Rearview)
 *  - Drives windshield optical glare + wiper micro-streak shader
 *  - Runs dynamic In-Cabin Sweeping Light synced to passing streetlamps, tunnel LEDs, & leading car brake lights!
 *  - Synchronizes 120Hz suspension roll/pitch/heave, steering, RHD two-tone woodgrain wheel, & LED lights
 */

export const ALPHARD_PAINTS = {
  pearl: { labelJa: 'パール白', color: 0xeef1f6, metalness: 0.24, roughness: 0.14, clearcoat: 1.0 },
  black: { labelJa: 'ブラック', color: 0x090a0e, metalness: 0.36, roughness: 0.10, clearcoat: 1.0 },
  silver: { labelJa: 'シルバー', color: 0x89929e, metalness: 0.74, roughness: 0.16, clearcoat: 1.0 },
};

export class AlphardRig {
  constructor(scene, gltfScene, baseUrl = '/') {
    this.root = new THREE.Group();
    this.scene = scene;
    this.baseUrl = baseUrl;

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

    // Cockpit optical shaders
    this.mirrorMat = createBokehMirrorMaterial();
    this.windshieldMat = createWindshieldOpticalMaterial();

    // Load fine automotive leather grain normal map
    const texLoader = new THREE.TextureLoader();
    this.leatherNormal = texLoader.load(`${this.baseUrl}textures/leather_normal.png`);
    this.leatherNormal.wrapS = THREE.RepeatWrapping;
    this.leatherNormal.wrapT = THREE.RepeatWrapping;
    this.leatherNormal.repeat.set(9, 9);

    this._bindAndUpgradeMaterials();
    this._setupRealLights();
    this.setPaint('pearl');
  }

  _bindAndUpgradeMaterials() {
    const naviTex = createNightNaviTexture();
    const clusterTex = createNightClusterTexture();

    // Shared high-reflection smoked privacy glass (MeshPhysicalMaterial)
    const privacyGlassMat = new THREE.MeshPhysicalMaterial({
      color: 0x05070a,
      metalness: 0.12,
      roughness: 0.025,
      clearcoat: 1.0,
      clearcoatRoughness: 0.03,
      reflectivity: 1.0,
      envMapIntensity: 2.1,
      transparent: true,
      opacity: 0.93,
    });

    // Shared clearcoat exterior body paint (MeshPhysicalMaterial)
    const physicalPaintMat = new THREE.MeshPhysicalMaterial({
      color: 0xeef1f6,
      metalness: 0.24,
      roughness: 0.14,
      clearcoat: 1.0,
      clearcoatRoughness: 0.06,
      reflectivity: 1.0,
      envMapIntensity: 1.55,
    });
    this.mats.paint = physicalPaintMat;

    // Shared matte synthetic stitched-leather dashboard/wheel material (high roughness + pebble normal!)
    const matteLeatherMat = new THREE.MeshStandardMaterial({
      color: 0x161619,
      roughness: 0.86,
      metalness: 0.02,
      normalMap: this.leatherNormal,
      normalScale: new THREE.Vector2(0.45, 0.45),
      envMapIntensity: 0.35,
    });

    // Shared glossy dark Uzukuri woodgrain for steering wheel top arc & dash inlay
    const glossWoodMat = new THREE.MeshPhysicalMaterial({
      color: 0x26130a,
      roughness: 0.11,
      metalness: 0.05,
      clearcoat: 1.0,
      clearcoatRoughness: 0.04,
      envMapIntensity: 1.4,
    });

    // Subdued Night-Mode 14" Navi & 12.3" Cluster screens
    const naviScreenMat = new THREE.MeshStandardMaterial({
      map: naviTex,
      emissiveMap: naviTex,
      emissive: new THREE.Color(0xcbd5e1),
      emissiveIntensity: 0.45,
      roughness: 0.12,
      metalness: 0.05,
      side: THREE.DoubleSide,
    });
    const clusterScreenMat = new THREE.MeshStandardMaterial({
      map: clusterTex,
      emissiveMap: clusterTex,
      emissive: new THREE.Color(0xdbeafe),
      emissiveIntensity: 0.52,
      roughness: 0.12,
      metalness: 0.05,
      side: THREE.DoubleSide,
    });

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

      if (!obj.isMesh || !obj.material) return;
      const mn = obj.material.name || '';

      // Snapshot original vertices of exterior body panels for real speed-based crash crumple!
      const isInteriorOrWheel =
        obj.name.startsWith('Wheel') ||
        obj.name.startsWith('Mirror_Glass') ||
        obj.name === 'Inner_Mirror_Glass' ||
        obj.name === 'Windshield_Glass' ||
        obj.name.includes('Steering') ||
        obj.name.includes('Dash') ||
        obj.name.includes('Navi') ||
        obj.name.includes('Cluster') ||
        obj.name.includes('Seat') ||
        obj.name.includes('Console');
      if (!isInteriorOrWheel && obj.geometry && obj.geometry.attributes?.position) {
        if (!this.deformMeshes) this.deformMeshes = [];
        // Ensure unique geometry instance before mutating vertices
        obj.geometry = obj.geometry.clone();
        const posAttr = obj.geometry.attributes.position;
        this.deformMeshes.push({
          mesh: obj,
          orig: new Float32Array(posAttr.array),
        });
      }

      // Apply procedural bokeh mirror shader to side mirrors & inner rearview mirror!
      if (
        obj.name === 'Mirror_Glass_L' ||
        obj.name === 'Mirror_Glass_R' ||
        obj.name === 'Inner_Mirror_Glass'
      ) {
        obj.material = this.mirrorMat;
        obj.castShadow = false;
        return;
      }

      // Apply subtle dashcam optical glare & reflection shader to main windshield!
      if (obj.name === 'Windshield_Glass') {
        obj.material = this.windshieldMat;
        obj.castShadow = false;
        return;
      }

      // Upgrade exterior paint, privacy glass, leather, woodgrain, & night-mode displays!
      if (mn === 'Alphard_PearlWhite') {
        obj.material = physicalPaintMat;
      } else if (mn === 'Privacy_Glass') {
        obj.material = privacyGlassMat;
      } else if (mn === 'Interior_LeatherMatte') {
        obj.material = matteLeatherMat;
      } else if (mn === 'Steering_WoodGloss' || mn === 'Interior_Woodgrain') {
        obj.material = glossWoodMat;
      } else if (mn === 'Interior_NaviScreen') {
        obj.material = naviScreenMat;
      } else if (mn === 'Interior_ClusterScreen') {
        obj.material = clusterScreenMat;
      } else if (mn === 'Headlight_LED') {
        this.mats.headlight = obj.material;
      } else if (mn === 'DRL_LED') {
        this.mats.drl = obj.material;
      } else if (mn === 'Tail_LED') {
        this.mats.tail = obj.material;
      } else if (mn === 'Brake_LED') {
        this.mats.brake = obj.material;
      } else if (mn === 'TurnSignal_L_Mat') {
        this.mats.turnL = obj.material;
      } else if (mn === 'TurnSignal_R_Mat') {
        this.mats.turnR = obj.material;
      } else if (mn === 'Reverse_LED') {
        this.mats.reverse = obj.material;
      }
    });

    this._lastDamageHash = -1;
    this._smokeTimer = 0;
  }

  _setupRealLights() {
    this.headlightSpots = [];
    const targetParent = this.chassis || this.root;

    // Dual Bi-Beam LED SpotLights projecting clean crisp beams forward
    for (const side of [-0.66, 0.66]) {
      const spot = new THREE.SpotLight(0xf3f7ff, 0, 105, Math.PI * 0.24, 0.56, 1.32);
      spot.position.set(side, 0.94, -2.42);
      const target = new THREE.Object3D();
      target.position.set(side * 1.4, 0.22, -34.0);
      targetParent.add(spot);
      targetParent.add(target);
      spot.target = target;
      this.headlightSpots.push(spot);
    }

    // Subtle crimson brake bounce onto asphalt behind Alphard (only when braking)
    this.brakeGlow = new THREE.PointLight(0xff1810, 0, 9, 2.2);
    this.brakeGlow.position.set(0, 0.56, 3.05);
    targetParent.add(this.brakeGlow);

    // === NIGHT COCKPIT REALISM: Dynamic Sweeping Overhead Light Reflection Inside Cabin! ===
    // Glides from front windshield (-Z) across matte leather dash, glossy wood wheel top, & A-pillar interior!
    this.cabinSweepLight = new THREE.PointLight(0xffcb8c, 0, 3.6, 1.8);
    this.cabinSweepLight.position.set(0.15, 1.62, -1.15);
    targetParent.add(this.cabinSweepLight);

    // Whisper-soft subdued Night-Mode dashboard display ambient bounce (illuminates only immediate leather console!)
    this.dashGlowLight = new THREE.PointLight(0x5b9bd5, 0.22, 1.6, 2.2);
    this.dashGlowLight.position.set(0.16, 1.16, -0.62);
    targetParent.add(this.dashGlowLight);
  }

  setPaint(key) {
    const p = ALPHARD_PAINTS[key] || ALPHARD_PAINTS.pearl;
    if (this.mats.paint) {
      this.mats.paint.color.setHex(p.color);
      this.mats.paint.metalness = p.metalness;
      this.mats.paint.roughness = p.roughness;
      this.mats.paint.clearcoat = p.clearcoat;
      this.mats.paint.clearcoatRoughness = 0.06;
    }
  }

  _applyVisualDeformation(dmg) {
    if (!this.deformMeshes || this.deformMeshes.length === 0) return;

    const hash =
      Math.round(dmg.front * 100) +
      Math.round(dmg.rear * 100) * 101 +
      Math.round(dmg.left * 100) * 10201 +
      Math.round(dmg.right * 100) * 1030301;
    if (hash === this._lastDamageHash) return;
    this._lastDamageHash = hash;

    const fD = dmg.front;
    const rD = dmg.rear;
    const lD = dmg.left;
    const riD = dmg.right;
    const anyDmg = fD > 0.005 || rD > 0.005 || lD > 0.005 || riD > 0.005;

    for (let m = 0; m < this.deformMeshes.length; m++) {
      const { mesh, orig } = this.deformMeshes[m];
      const posAttr = mesh.geometry.attributes.position;
      const arr = posAttr.array;

      if (!anyDmg) {
        arr.set(orig);
        posAttr.needsUpdate = true;
        mesh.geometry.computeVertexNormals();
        continue;
      }

      for (let i = 0; i < orig.length; i += 3) {
        let x = orig[i];
        let y = orig[i + 1];
        let z = orig[i + 2];

        // Keep driver head-space inside cabin unobstructed in Cockpit POV
        const inCabinCore = Math.abs(x) < 0.68 && z > -0.85 && z < 0.85 && y > 1.05;
        if (!inCabinCore) {
          const wrinkle = Math.sin(x * 11.7 + y * 15.3 + z * 9.1);
          const wrinkle2 = Math.cos(x * 17.1 - z * 13.4);

          // Front nose crush + realistic upward hood buckle!
          if (fD > 0.01 && z < -1.15) {
            const fWeight = Math.min(1.0, (-1.15 - z) / 1.35);
            const crushZ = fD * fWeight * fWeight * (0.48 + 0.14 * wrinkle);
            z += crushZ;
            if (y > 0.65 && y < 1.38) {
              // Hood buckles upward in the middle & crumples unevenly!
              const hoodCenter = Math.max(0, 1.0 - Math.abs(x) * 1.05);
              y += fD * fWeight * (0.14 * hoodCenter + 0.055 * wrinkle2);
            }
            x += fD * fWeight * 0.06 * wrinkle2;
          }

          // Rear tailgate / bumper cave-in
          if (rD > 0.01 && z > 1.35) {
            const rWeight = Math.min(1.0, (z - 1.35) / 1.2);
            z -= rD * rWeight * rWeight * (0.42 + 0.12 * wrinkle);
            y += rD * rWeight * 0.04 * wrinkle2;
          }

          // Left side panel dent & cave-in (-X)
          if (lD > 0.01 && x < -0.58) {
            const lWeight = Math.min(1.0, (-0.58 - x) / 0.42);
            x += lD * lWeight * (0.24 + 0.075 * wrinkle);
            y += lD * lWeight * 0.035 * wrinkle2;
          }

          // Right side panel dent & cave-in (+X)
          if (riD > 0.01 && x > 0.58) {
            const riWeight = Math.min(1.0, (x - 0.58) / 0.42);
            x -= riD * riWeight * (0.24 + 0.075 * wrinkle);
            y += riD * riWeight * 0.035 * wrinkle2;
          }
        }

        arr[i] = x;
        arr[i + 1] = y;
        arr[i + 2] = z;
      }

      posAttr.needsUpdate = true;
      mesh.geometry.computeVertexNormals();
    }
  }

  /**
   * Synchronizes the 3D Blender Alphard rig, real-time crash deformation, bokeh mirrors,
   * windshield glare/cracks, and dynamic in-cabin streetlamp/tunnel/brake light sweeps with 120Hz physics!
   */
  update(
    physics,
    timeSec,
    lightingPresetId,
    isCockpit = false,
    trafficVehicles = [],
    tailgateFlash = 0,
    frontBrakeGlow = 0,
    crashEffects = null,
    dt = 0.016
  ) {
    const f = physics.roadFrame;
    const dmg = physics.damage;

    // 0. Real-time 3D vertex crumple deformation & repair restore
    if (physics.repairFlag) {
      this._lastDamageHash = -1;
      physics.repairFlag = false;
    }
    this._applyVisualDeformation(dmg);

    // 1. Align root with 3D road deck surface normal + vehicle world yaw
    const fwdWorld = new THREE.Vector3(-Math.sin(physics.yaw), 0, -Math.cos(physics.yaw));
    fwdWorld.addScaledVector(f.up, -fwdWorld.dot(f.up)).normalize();
    const rightWorld = new THREE.Vector3().crossVectors(fwdWorld, f.up).normalize();
    const upWorld = new THREE.Vector3().crossVectors(rightWorld, fwdWorld).normalize();

    const basis = new THREE.Matrix4().makeBasis(rightWorld, upWorld, fwdWorld.clone().negate());
    this.root.position.copy(physics.position);
    this.root.quaternion.setFromRotationMatrix(basis);

    // 2. Apply real 2nd-order suspension roll, pitch (dive/squat), heave, & slight damaged frame sag
    if (this.chassis) {
      const dmgSagY = -dmg.front * 0.045;
      const dmgTiltZ = (dmg.left - dmg.right) * 0.042;
      this.chassis.position.y = physics.bodyHeave + dmgSagY;
      this.chassis.rotation.x = physics.bodyPitch - dmg.front * 0.028;
      this.chassis.rotation.z = -physics.bodyRoll + dmgTiltZ;
    }

    // 3. Independent 4-wheel steering, rolling spin, bump jounce, & bent-axle camber/wobble when crashed!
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
        if (code === 'FL') {
          const bendL = dmg.wheelBendL;
          hub.rotation.y = physics.steerAngle + bendL * 0.14 * Math.sin(physics.wheelSpin * 0.9);
          hub.rotation.z = -bendL * 0.24;
        } else if (code === 'FR') {
          const bendR = dmg.wheelBendR;
          hub.rotation.y = physics.steerAngle + bendR * 0.14 * Math.sin(physics.wheelSpin * 0.9 + 1.2);
          hub.rotation.z = bendR * 0.24;
        }
      }
      if (wheel) {
        wheel.rotation.x = -physics.wheelSpin;
      }
    }

    // 4. Rotate RHD Two-Tone Woodgrain + Leather Steering Wheel cleanly
    if (this.steeringWheel) {
      this.steeringWheel.rotation.set(0.32, 0, physics.steeringWheelAngle);
    }

    // 5. Dynamic Automotive LED Lighting (with realistic damage flicker / broken headlight knockout!)
    const autoLights = physics.headlightsOn || f.tunnelFactor > 0.25 || lightingPresetId !== 'day';
    const hlIntensity = autoLights ? (physics.highBeam ? 135 : 86) : 0;
    const isDayOutside = lightingPresetId === 'day' && f.tunnelFactor < 0.25;

    const flickerL = dmg.front > 0.72 ? 0.0 : dmg.front > 0.32 ? (Math.sin(timeSec * 39.0) > -0.25 ? 0.7 : 0.08) : 1.0;
    const flickerR = dmg.front > 0.85 || dmg.right > 0.7 ? 0.0 : dmg.front > 0.45 ? (Math.sin(timeSec * 53.0 + 1.7) > 0.0 ? 0.65 : 0.05) : 1.0;

    if (this.headlightSpots.length >= 2) {
      const baseSpot = isDayOutside && !physics.highBeam ? hlIntensity * 0.22 : hlIntensity;
      this.headlightSpots[0].intensity = baseSpot * flickerL;
      this.headlightSpots[1].intensity = baseSpot * flickerR;
      this.headlightSpots[0].distance = physics.highBeam ? 150 : 105;
      this.headlightSpots[1].distance = physics.highBeam ? 150 : 105;
    }

    const avgHlHealth = (flickerL + flickerR) * 0.5;
    if (this.mats.headlight) {
      this.mats.headlight.emissiveIntensity = autoLights ? (physics.highBeam ? 7.5 : 5.2) * avgHlHealth : 0.3;
    }
    if (this.mats.drl) {
      this.mats.drl.emissiveIntensity = 3.2 * Math.max(0.15, avgHlHealth);
    }
    const rearHealth = dmg.rear > 0.75 ? 0.25 : 1.0;
    if (this.mats.tail) {
      this.mats.tail.emissiveIntensity = (autoLights ? 2.1 : 0.5) * rearHealth;
    }
    if (this.mats.brake) {
      this.mats.brake.emissiveIntensity = (physics.brakeLightOn ? 6.2 : autoLights ? 0.9 : 0.12) * rearHealth;
    }
    if (this.mats.reverse) {
      this.mats.reverse.emissiveIntensity = physics.reverseLightOn ? 5.2 : 0.06;
    }
    this.brakeGlow.intensity = physics.brakeLightOn ? 4.8 * rearHealth : 0.0;
    this.brakeGlow.visible = physics.brakeLightOn;

    // Emit realistic radiator steam / dark engine smoke when front/engine is damaged!
    if (crashEffects && dmg.engine > 0.25) {
      this._smokeTimer += dt;
      const interval = dmg.engine > 0.65 ? 0.065 : 0.14;
      if (this._smokeTimer >= interval) {
        this._smokeTimer = 0;
        const hoodWorld = new THREE.Vector3(0.0, 1.08, -1.85).applyMatrix4(this.root.matrixWorld);
        const carVel = fwdWorld.clone().multiplyScalar(physics.vLong);
        const smokeType = dmg.engine > 0.75 ? (Math.random() > 0.75 ? 'fire' : 'dark') : dmg.engine > 0.48 ? 'dark' : 'steam';
        crashEffects.spawnSmoke(hoodWorld, smokeType, carVel, 0.55 + dmg.engine * 0.6);
      }
    }

    // Turn signals
    const blinkOn = Math.floor(timeSec / 0.38) % 2 === 0;
    const leftOn = (physics.blinker === -1 || physics.blinker === 2) && blinkOn;
    const rightOn = (physics.blinker === 1 || physics.blinker === 2) && blinkOn;
    if (this.mats.turnL) this.mats.turnL.emissiveIntensity = leftOn ? 8.5 : 0.06;
    if (this.mats.turnR) this.mats.turnR.emissiveIntensity = rightOn ? 8.5 : 0.06;

    // 6. Update Lightweight Procedural Bokeh Mirrors (with live rear high-beam flash!)
    const nightMix = lightingPresetId === 'night' ? 1.0 : lightingPresetId === 'dusk' ? 0.72 : 0.08;
    this.mirrorMat.uniforms.uTime.value = timeSec;
    this.mirrorMat.uniforms.uDistance.value = physics.s;
    this.mirrorMat.uniforms.uSpeed.value = Math.abs(physics.vLong);
    this.mirrorMat.uniforms.uTunnel.value = f.tunnelFactor;
    this.mirrorMat.uniforms.uSpiral.value = f.isSpiral ? 1.0 : 0.0;
    this.mirrorMat.uniforms.uNightMix.value = nightMix;
    this.mirrorMat.uniforms.uTailgateFlash.value = tailgateFlash;

    // 7. Dynamic In-Cabin Sweeping Light & Windshield Optical Glare + Spiderweb Cracks!
    const inTunnel = f.tunnelFactor > 0.35;
    const lampSpacing = inTunnel ? 13.0 : 44.0;
    const lampPhase = ((physics.s % lampSpacing) + lampSpacing) % lampSpacing / lampSpacing;
    const sweepEnv = Math.pow(Math.sin(lampPhase * Math.PI), 2.2);

    let leadRedFactor = frontBrakeGlow;
    for (let i = 0; i < trafficVehicles.length; i++) {
      const tv = trafficVehicles[i];
      if (tv.phase === 'crash_fall') continue;
      const gap = tv.s - physics.s;
      if (gap > 3.5 && gap < 28 && Math.abs(tv.lateral - physics.lateral) < 3.4) {
        leadRedFactor = Math.max(leadRedFactor, 1.0 - (gap - 3.5) / 24.5);
      }
    }

    const sweepCol = new THREE.Color(
      inTunnel ? (f.isSpiral ? 0xffa640 : 0xfff0dc) : 0xffcb88
    );
    if (tailgateFlash > 0.4) {
      sweepCol.setHex(0xe8f2ff); // Dazzling white flash from rear tailgater reflecting inside cabin!
    } else if (leadRedFactor > 0.15) {
      sweepCol.lerp(new THREE.Color(0xff2418), Math.min(0.85, leadRedFactor * 0.7));
    }

    const sweepZ = tailgateFlash > 0.4 ? -0.35 : THREE.MathUtils.lerp(-1.55, 0.25, lampPhase);
    this.cabinSweepLight.position.set(0.22, 1.62, sweepZ);
    this.cabinSweepLight.color.copy(sweepCol);

    const activeDarkEnv = Math.max(f.tunnelFactor, nightMix);
    this.cabinSweepLight.intensity = isCockpit
      ? (sweepEnv * 1.15 + leadRedFactor * 0.75 + tailgateFlash * 1.6) * activeDarkEnv
      : 0.0;
    this.cabinSweepLight.visible = this.cabinSweepLight.intensity > 0.02;
    this.dashGlowLight.intensity = isCockpit ? 0.18 * activeDarkEnv : 0.0;
    this.dashGlowLight.visible = this.dashGlowLight.intensity > 0.01;

    this.windshieldMat.uniforms.uCockpitActive.value = isCockpit ? 1.0 : 0.0;
    this.windshieldMat.uniforms.uLampGlare.value = (sweepEnv * 0.65 + leadRedFactor * 0.45) * activeDarkEnv;
    this.windshieldMat.uniforms.uGlareColor.value.copy(sweepCol);
    this.windshieldMat.uniforms.uGlarePos.value.set(
      0.52 + Math.sin(physics.s * 0.03) * 0.14,
      THREE.MathUtils.lerp(0.62, 0.95, lampPhase)
    );
    this.windshieldMat.uniforms.uCrackIntensity.value = dmg.windshield;
  }

  /**
   * Computes world-space camera pose for Chase, RHD Driver Cockpit POV (with G-force head motion!),
   * Hood, Bumper, and Cinematic Orbit.
   */
  getCameraPose(mode, physics, timeSec, orbitAngle = 0) {
    const pos = new THREE.Vector3();
    const lookAt = new THREE.Vector3();
    const up = new THREE.Vector3(0, 1, 0);

    this.root.updateMatrixWorld(true);
    const bodyRef = this.chassis || this.root;

    if (mode === 'cockpit') {
      // Authentic RHD Alphard Driver POV with Centrifugal G-Force Head Shift, Pitch Pull, & Road Micro-Vibration!
      const speedNorm = Math.min(1.0, physics.speedKmh / 140);
      const vibX = Math.sin(timeSec * 37.0) * 0.0018 * speedNorm;
      const vibY = (Math.cos(timeSec * 49.0) * 0.0024 + Math.sin(timeSec * 23.0) * 0.0014) * speedNorm;

      const latG = THREE.MathUtils.clamp(-physics.accelLat / 9.81, -1.0, 1.0);
      const longG = THREE.MathUtils.clamp(physics.accelLong / 9.81, -1.0, 1.0);
      const headShiftX = latG * 0.036;
      const headShiftZ = longG * 0.042;
      const headShiftY = longG * 0.014;

      // Framed cleanly ahead of seat cushion so glossy woodgrain wheel + glowing white switches + matte leather dash +
      // 14" nav + dual A-pillar/triangular quarter glass + rounded side mirror + ADAS/rearview mirror are ALL in view!
      pos.set(0.42 + headShiftX + vibX, 1.35 + headShiftY + vibY, -0.03 + headShiftZ).applyMatrix4(bodyRef.matrixWorld);
      lookAt.set(0.36 + headShiftX * 4.5, 1.04 + longG * 0.45, -22.0).applyMatrix4(bodyRef.matrixWorld);

      // Subtle centrifugal head roll + chassis suspension roll
      const headRoll = -latG * 0.028;
      up.set(Math.sin(headRoll), Math.cos(headRoll), 0).transformDirection(bodyRef.matrixWorld).normalize();
    } else if (mode === 'hood') {
      pos.set(0.0, 1.44, -0.85).applyMatrix4(bodyRef.matrixWorld);
      lookAt.set(0.0, 1.22, -30.0).applyMatrix4(bodyRef.matrixWorld);
    } else if (mode === 'bumper') {
      pos.set(0.0, 0.72, -2.55).applyMatrix4(bodyRef.matrixWorld);
      lookAt.set(0.0, 0.78, -32.0).applyMatrix4(bodyRef.matrixWorld);
    } else if (mode === 'orbit') {
      const r = 7.2;
      const ox = Math.sin(orbitAngle) * r;
      const oz = Math.cos(orbitAngle) * r;
      pos.set(ox, 2.15, oz).applyMatrix4(this.root.matrixWorld);
      lookAt.set(0, 1.05, 0).applyMatrix4(this.root.matrixWorld);
    } else {
      // Photorealistic GT7 / Automotive Chase Camera with dynamic pitch/accel pullback & subtle road shake!
      const speedRatio = Math.min(1, physics.speedKmh / 180);
      const longG = THREE.MathUtils.clamp(physics.accelLong / 9.81, -1.0, 1.0);
      const backDist = 6.25 + speedRatio * 0.85 + longG * 0.42;
      const height = 2.10 - speedRatio * 0.12 - longG * 0.08;
      const sideSwing = -physics.steerInput * 0.52 - physics.yawRate * 0.42;
      const vibY = Math.sin(timeSec * 41.0) * 0.008 * speedRatio;
      pos.set(sideSwing, height + vibY, backDist).applyMatrix4(this.root.matrixWorld);
      lookAt.set(0, 1.24 + physics.bodyPitch * 2.2, -12.0).applyMatrix4(this.root.matrixWorld);
    }

    return { pos, lookAt, up };
  }
}
