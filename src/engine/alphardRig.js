import * as THREE from 'three';
import {
  createBokehMirrorMaterial,
  createWindshieldOpticalMaterial,
  createNightNaviTexture,
  createNightClusterTexture,
} from './cockpitShaders.js';

/**
 * Dual-Vehicle Dynamic Rig Controller:
 *  1) 40-Series Toyota Alphard Executive Lounge (`alphard`)
 *  2) 警視庁 高速道路交通警察隊 220系クラウン パトカー (`patrol`)
 *
 * Features on BOTH vehicles:
 *  - MeshPhysicalMaterial clearcoat paint & deep smoked privacy glass
 *  - Fine synthetic leather grain normal map (シボ感) on matte dashboard & steering wheel
 *  - Lightweight procedural nighttime bokeh mirrors & optical windshield glare + crash spiderweb cracks
 *  - Real-time 3D vertex crumple deformation, bent wheel camber, broken headlights, & engine smoke
 *  - Patrol Car: crisp "警視庁" door decals, V-shaped alternating red LED roof lightbar + front grille strobes,
 *    & real dynamic crimson PointLight bouncing red flashes across Yamate Tunnel walls & asphalt!
 */

export const ALPHARD_PAINTS = {
  pearl: { labelJa: 'パール白', patrolLabelJa: '警視庁パンダ', color: 0xeef1f6, metalness: 0.24, roughness: 0.14, clearcoat: 1.0 },
  black: { labelJa: 'ブラック', patrolLabelJa: '覆面ブラック', color: 0x090a0e, metalness: 0.36, roughness: 0.10, clearcoat: 1.0 },
  silver: { labelJa: 'シルバー', patrolLabelJa: '覆面シルバー', color: 0x89929e, metalness: 0.74, roughness: 0.16, clearcoat: 1.0 },
};

function createPoliceDoorTexture(flipHorizontal = false) {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 140;
  const ctx = c.getContext('2d');

  // Crisp glossy patrol white background matching Police_White upper door
  ctx.fillStyle = '#eff3f8';
  ctx.fillRect(0, 0, c.width, c.height);

  // Subtle top/bottom metallic pinstripe seam
  ctx.fillStyle = '#11151d';
  ctx.fillRect(0, 132, c.width, 8);

  ctx.save();
  if (flipHorizontal) {
    ctx.translate(c.width, 0);
    ctx.scale(-1, 1);
  }
  ctx.fillStyle = '#0b0e14';
  ctx.font = '900 76px "Noto Sans JP", "Hiragino Kaku Gothic ProN", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('警 視 庁', c.width * 0.5, c.height * 0.48);
  ctx.restore();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

export class AlphardRig {
  constructor(scene, alphardGltfScene, baseUrl = '/', patrolGltfScene = null) {
    this.root = new THREE.Group();
    this.scene = scene;
    this.baseUrl = baseUrl;
    this.scene.add(this.root);

    this.vehicleType = 'alphard'; // 'alphard' | 'patrol'
    this.currentPaintKey = 'pearl';

    // Shared cockpit optical shaders & textures
    this.mirrorMat = createBokehMirrorMaterial();
    this.windshieldMat = createWindshieldOpticalMaterial();
    this.naviTex = createNightNaviTexture();
    this.clusterTex = createNightClusterTexture();

    const texLoader = new THREE.TextureLoader();
    this.leatherNormal = texLoader.load(`${this.baseUrl}textures/leather_normal.png`);
    this.leatherNormal.wrapS = THREE.RepeatWrapping;
    this.leatherNormal.wrapT = THREE.RepeatWrapping;
    this.leatherNormal.repeat.set(9, 9);

    this.sharedMats = this._createSharedMaterials();

    // Register Alphard & optional Patrol Car models under this.root
    this.rigs = {};
    this.rigs.alphard = this._bindModel(alphardGltfScene, 'alphard');
    if (patrolGltfScene) {
      this.rigs.patrol = this._bindModel(patrolGltfScene, 'patrol');
      this.rigs.patrol.model.visible = false;
    }

    // Active rig aliases
    this.activeRig = this.rigs.alphard;
    this._syncActiveAliases();
    this._setupRealLights();
    this.setPaint('pearl');

    this._smokeTimer = 0;
  }

  _createSharedMaterials() {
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

    const alphardPaintMat = new THREE.MeshPhysicalMaterial({
      color: 0xeef1f6,
      metalness: 0.24,
      roughness: 0.14,
      clearcoat: 1.0,
      clearcoatRoughness: 0.06,
      reflectivity: 1.0,
      envMapIntensity: 1.55,
    });

    const policeWhiteMat = new THREE.MeshPhysicalMaterial({
      color: 0xf1f4f9,
      metalness: 0.16,
      roughness: 0.11,
      clearcoat: 1.0,
      clearcoatRoughness: 0.05,
      reflectivity: 1.0,
      envMapIntensity: 1.65,
    });

    const policeBlackMat = new THREE.MeshPhysicalMaterial({
      color: 0x0a0c10,
      metalness: 0.30,
      roughness: 0.10,
      clearcoat: 1.0,
      clearcoatRoughness: 0.05,
      reflectivity: 1.0,
      envMapIntensity: 1.7,
    });

    const policeDoorTex = createPoliceDoorTexture(false);
    const policeDoorMat = new THREE.MeshPhysicalMaterial({
      map: policeDoorTex,
      color: 0xffffff,
      metalness: 0.12,
      roughness: 0.14,
      clearcoat: 1.0,
      clearcoatRoughness: 0.06,
      envMapIntensity: 1.4,
    });

    const matteLeatherMat = new THREE.MeshStandardMaterial({
      color: 0x161619,
      roughness: 0.86,
      metalness: 0.02,
      normalMap: this.leatherNormal,
      normalScale: new THREE.Vector2(0.45, 0.45),
      envMapIntensity: 0.35,
    });

    const glossWoodMat = new THREE.MeshPhysicalMaterial({
      color: 0x26130a,
      roughness: 0.11,
      metalness: 0.05,
      clearcoat: 1.0,
      clearcoatRoughness: 0.04,
      envMapIntensity: 1.4,
    });

    const naviScreenMat = new THREE.MeshStandardMaterial({
      map: this.naviTex,
      emissiveMap: this.naviTex,
      emissive: new THREE.Color(0xcbd5e1),
      emissiveIntensity: 0.45,
      roughness: 0.12,
      metalness: 0.05,
      side: THREE.DoubleSide,
    });

    const clusterScreenMat = new THREE.MeshStandardMaterial({
      map: this.clusterTex,
      emissiveMap: this.clusterTex,
      emissive: new THREE.Color(0xdbeafe),
      emissiveIntensity: 0.52,
      roughness: 0.12,
      metalness: 0.05,
      side: THREE.DoubleSide,
    });

    return {
      privacyGlassMat,
      alphardPaintMat,
      policeWhiteMat,
      policeBlackMat,
      policeDoorMat,
      matteLeatherMat,
      glossWoodMat,
      naviScreenMat,
      clusterScreenMat,
    };
  }

  _bindModel(gltfScene, type) {
    this.root.add(gltfScene);
    const rig = {
      type,
      model: gltfScene,
      chassis: null,
      steeringWheel: null,
      hubs: {},
      wheels: {},
      baseHubY: {},
      deformMeshes: [],
      doorDecalMeshes: [],
      lightbarMeshes: [],
      lastDamageHash: -1,
      mats: {
        paint: type === 'patrol' ? this.sharedMats.policeWhiteMat : this.sharedMats.alphardPaintMat,
        headlight: null,
        drl: null,
        tail: null,
        brake: null,
        turnL: null,
        turnR: null,
        reverse: null,
        sirenL: null,
        sirenR: null,
        sirenCenter: null,
        sirenFrontL: null,
        sirenFrontR: null,
      },
    };

    gltfScene.traverse((obj) => {
      if (obj.isMesh) {
        obj.castShadow = true;
        obj.receiveShadow = true;
      }

      if (obj.name === 'Body_Chassis') rig.chassis = obj;
      if (obj.name === 'Steering_Wheel') rig.steeringWheel = obj;

      for (const code of ['FL', 'FR', 'RL', 'RR']) {
        if (obj.name === `WheelHub_${code}`) {
          rig.hubs[code] = obj;
          rig.baseHubY[code] = obj.position.y;
        }
        if (obj.name === `Wheel_${code}`) {
          rig.wheels[code] = obj;
        }
      }

      if (!obj.isMesh || !obj.material) return;
      const mn = obj.material.name || '';

      if (obj.name.startsWith('Police_DoorDecal')) {
        rig.doorDecalMeshes.push(obj);
      }
      if (obj.name.startsWith('Lightbar_')) {
        rig.lightbarMeshes.push(obj);
      }

      // Snapshot exterior body vertices for speed-based 3D crash crumple!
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
        obj.name.includes('Console') ||
        obj.name.includes('Siren_Amp');
      if (!isInteriorOrWheel && obj.geometry && obj.geometry.attributes?.position) {
        obj.geometry = obj.geometry.clone();
        const posAttr = obj.geometry.attributes.position;
        rig.deformMeshes.push({
          mesh: obj,
          orig: new Float32Array(posAttr.array),
        });
      }

      if (
        obj.name === 'Mirror_Glass_L' ||
        obj.name === 'Mirror_Glass_R' ||
        obj.name === 'Inner_Mirror_Glass'
      ) {
        obj.material = this.mirrorMat;
        obj.castShadow = false;
        return;
      }

      if (obj.name === 'Windshield_Glass') {
        obj.material = this.windshieldMat;
        obj.castShadow = false;
        return;
      }

      if (mn === 'Alphard_PearlWhite') {
        obj.material = this.sharedMats.alphardPaintMat;
      } else if (mn === 'Police_White') {
        obj.material = this.sharedMats.policeWhiteMat;
      } else if (mn === 'Police_Black') {
        obj.material = this.sharedMats.policeBlackMat;
      } else if (mn === 'Police_DoorDecal_L' || mn === 'Police_DoorDecal_R') {
        obj.material = this.sharedMats.policeDoorMat;
      } else if (mn === 'Privacy_Glass') {
        obj.material = this.sharedMats.privacyGlassMat;
      } else if (mn === 'Interior_LeatherMatte') {
        obj.material = this.sharedMats.matteLeatherMat;
      } else if (mn === 'Steering_WoodGloss' || mn === 'Interior_Woodgrain') {
        obj.material = this.sharedMats.glossWoodMat;
      } else if (mn === 'Interior_NaviScreen') {
        obj.material = this.sharedMats.naviScreenMat;
      } else if (mn === 'Interior_ClusterScreen') {
        obj.material = this.sharedMats.clusterScreenMat;
      } else if (mn === 'Headlight_LED') {
        rig.mats.headlight = obj.material;
      } else if (mn === 'DRL_LED') {
        rig.mats.drl = obj.material;
      } else if (mn === 'Tail_LED') {
        rig.mats.tail = obj.material;
      } else if (mn === 'Brake_LED') {
        rig.mats.brake = obj.material;
      } else if (mn === 'TurnSignal_L_Mat') {
        rig.mats.turnL = obj.material;
      } else if (mn === 'TurnSignal_R_Mat') {
        rig.mats.turnR = obj.material;
      } else if (mn === 'Reverse_LED') {
        rig.mats.reverse = obj.material;
      } else if (mn === 'Siren_Red_L') {
        rig.mats.sirenL = obj.material;
      } else if (mn === 'Siren_Red_R') {
        rig.mats.sirenR = obj.material;
      } else if (mn === 'Siren_Center') {
        rig.mats.sirenCenter = obj.material;
      } else if (mn === 'Siren_Front_L') {
        rig.mats.sirenFrontL = obj.material;
      } else if (mn === 'Siren_Front_R') {
        rig.mats.sirenFrontR = obj.material;
      }
    });

    return rig;
  }

  _syncActiveAliases() {
    const r = this.activeRig;
    this.model = r.model;
    this.chassis = r.chassis;
    this.steeringWheel = r.steeringWheel;
    this.hubs = r.hubs;
    this.wheels = r.wheels;
    this.baseHubY = r.baseHubY;
    this.deformMeshes = r.deformMeshes;
    this.mats = r.mats;
  }

  setVehicleType(type) {
    const nextType = type === 'patrol' && this.rigs.patrol ? 'patrol' : 'alphard';
    if (this.vehicleType === nextType) return nextType;
    this.vehicleType = nextType;

    for (const [k, rig] of Object.entries(this.rigs)) {
      rig.model.visible = k === nextType;
      rig.lastDamageHash = -1; // re-sync deformation cleanly on active model
    }
    this.activeRig = this.rigs[nextType];
    this._syncActiveAliases();
    this._reparentLights();
    this.setPaint(this.currentPaintKey);
    return nextType;
  }

  _setupRealLights() {
    this.headlightSpots = [];
    this.headlightTargets = [];

    for (const side of [-0.66, 0.66]) {
      const spot = new THREE.SpotLight(0xf3f7ff, 0, 105, Math.PI * 0.24, 0.56, 1.32);
      spot.position.set(side, 0.88, -2.42);
      const target = new THREE.Object3D();
      target.position.set(side * 1.4, 0.22, -34.0);
      spot.target = target;
      this.headlightSpots.push(spot);
      this.headlightTargets.push(target);
    }

    this.brakeGlow = new THREE.PointLight(0xff1810, 0, 9, 2.2);
    this.brakeGlow.position.set(0, 0.56, 3.05);

    this.cabinSweepLight = new THREE.PointLight(0xffcb8c, 0, 3.6, 1.8);
    this.cabinSweepLight.position.set(0.15, 1.52, -1.15);

    this.dashGlowLight = new THREE.PointLight(0x5b9bd5, 0.22, 1.6, 2.2);
    this.dashGlowLight.position.set(0.16, 1.12, -0.62);

    // Dynamic Police Siren Roof Flash Light (casts pulsing red reflections on Yamate Tunnel walls & asphalt!)
    this.sirenGlowLight = new THREE.PointLight(0xff0f1e, 0, 34, 1.5);
    this.sirenGlowLight.position.set(0, 1.88, -0.05);
    this.sirenGlowLight.visible = false;

    this._reparentLights();
  }

  _reparentLights() {
    const targetParent = this.chassis || this.root;
    for (let i = 0; i < this.headlightSpots.length; i++) {
      targetParent.add(this.headlightSpots[i]);
      targetParent.add(this.headlightTargets[i]);
    }
    targetParent.add(this.brakeGlow);
    targetParent.add(this.cabinSweepLight);
    targetParent.add(this.dashGlowLight);
    targetParent.add(this.sirenGlowLight);
  }

  setPaint(key) {
    this.currentPaintKey = key;
    const p = ALPHARD_PAINTS[key] || ALPHARD_PAINTS.pearl;

    // Update Alphard clearcoat paint
    this.sharedMats.alphardPaintMat.color.setHex(p.color);
    this.sharedMats.alphardPaintMat.metalness = p.metalness;
    this.sharedMats.alphardPaintMat.roughness = p.roughness;
    this.sharedMats.alphardPaintMat.clearcoat = p.clearcoat;
    this.sharedMats.alphardPaintMat.clearcoatRoughness = 0.06;

    // Update Patrol Car livery: 'pearl' = iconic Panda White/Black + 警視庁, 'black'/'silver' = Unmarked (覆面パトカー)!
    const isPanda = key === 'pearl';
    if (isPanda) {
      this.sharedMats.policeWhiteMat.color.setHex(0xf1f4f9);
      this.sharedMats.policeWhiteMat.metalness = 0.16;
      this.sharedMats.policeWhiteMat.roughness = 0.11;
      this.sharedMats.policeBlackMat.color.setHex(0x0a0c10);
      this.sharedMats.policeBlackMat.metalness = 0.30;
    } else {
      this.sharedMats.policeWhiteMat.color.setHex(p.color);
      this.sharedMats.policeWhiteMat.metalness = p.metalness;
      this.sharedMats.policeWhiteMat.roughness = p.roughness;
      this.sharedMats.policeBlackMat.color.setHex(p.color);
      this.sharedMats.policeBlackMat.metalness = p.metalness;
    }

    if (this.rigs.patrol) {
      for (const m of this.rigs.patrol.doorDecalMeshes) {
        m.visible = isPanda;
      }
    }
  }

  _applyVisualDeformation(dmg) {
    const rig = this.activeRig;
    if (!rig || !rig.deformMeshes || rig.deformMeshes.length === 0) return;

    const hash =
      Math.round(dmg.front * 100) +
      Math.round(dmg.rear * 100) * 101 +
      Math.round(dmg.left * 100) * 10201 +
      Math.round(dmg.right * 100) * 1030301;
    if (hash === rig.lastDamageHash) return;
    rig.lastDamageHash = hash;

    const fD = dmg.front;
    const rD = dmg.rear;
    const lD = dmg.left;
    const riD = dmg.right;
    const anyDmg = fD > 0.005 || rD > 0.005 || lD > 0.005 || riD > 0.005;

    for (let m = 0; m < rig.deformMeshes.length; m++) {
      const { mesh, orig } = rig.deformMeshes[m];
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

        const inCabinCore = Math.abs(x) < 0.68 && z > -0.85 && z < 0.85 && y > 0.92;
        if (!inCabinCore) {
          const wrinkle = Math.sin(x * 11.7 + y * 15.3 + z * 9.1);
          const wrinkle2 = Math.cos(x * 17.1 - z * 13.4);

          if (fD > 0.01 && z < -1.15) {
            const fWeight = Math.min(1.0, (-1.15 - z) / 1.35);
            const crushZ = fD * fWeight * fWeight * (0.48 + 0.14 * wrinkle);
            z += crushZ;
            if (y > 0.58 && y < 1.38) {
              const hoodCenter = Math.max(0, 1.0 - Math.abs(x) * 1.05);
              y += fD * fWeight * (0.14 * hoodCenter + 0.055 * wrinkle2);
            }
            x += fD * fWeight * 0.06 * wrinkle2;
          }

          if (rD > 0.01 && z > 1.35) {
            const rWeight = Math.min(1.0, (z - 1.35) / 1.2);
            z -= rD * rWeight * rWeight * (0.42 + 0.12 * wrinkle);
            y += rD * rWeight * 0.04 * wrinkle2;
          }

          if (lD > 0.01 && x < -0.58) {
            const lWeight = Math.min(1.0, (-0.58 - x) / 0.42);
            x += lD * lWeight * (0.24 + 0.075 * wrinkle);
            y += lD * lWeight * 0.035 * wrinkle2;
          }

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

  update(
    physics,
    timeSec,
    lightingPresetId,
    isCockpit = false,
    trafficVehicles = [],
    tailgateFlash = 0,
    frontBrakeGlow = 0,
    crashEffects = null,
    dt = 0.016,
    sirenActive = false
  ) {
    const f = physics.roadFrame;
    const dmg = physics.damage;
    const isPatrol = this.vehicleType === 'patrol';

    if (physics.repairFlag) {
      for (const rig of Object.values(this.rigs)) rig.lastDamageHash = -1;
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

    // 2. Suspension roll, pitch, heave (Crown Patrol sedan has tighter, lower sport roll!)
    const rollMult = isPatrol ? 0.68 : 1.0;
    if (this.chassis) {
      const dmgSagY = -dmg.front * 0.045;
      const dmgTiltZ = (dmg.left - dmg.right) * 0.042;
      this.chassis.position.y = physics.bodyHeave + dmgSagY;
      this.chassis.rotation.x = physics.bodyPitch * rollMult - dmg.front * 0.028;
      this.chassis.rotation.z = -physics.bodyRoll * rollMult + dmgTiltZ;
    }

    // 3. Independent 4-wheel steering, rolling spin, jounce, & bent-axle camber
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
        hub.position.y = (this.baseHubY[code] || 0.355) + jounceMap[code];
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

    // 4. Rotate RHD Steering Wheel
    if (this.steeringWheel) {
      this.steeringWheel.rotation.set(0.32, 0, physics.steeringWheelAngle);
    }

    // 5. Dynamic Automotive LEDs + Damage Flicker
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

    // 5.5 Japanese Police Patrol Car Red LED Lightbar & Front Grille Strobe Animation!
    let sirenCabinFlash = 0;
    if (isPatrol) {
      const fastPhase = (timeSec * 6.5) % 2.0;
      const leftBurst = fastPhase < 0.85 && Math.floor(fastPhase * 9.0) % 2 === 0;
      const rightBurst = fastPhase >= 1.0 && fastPhase < 1.85 && Math.floor((fastPhase - 1.0) * 9.0) % 2 === 0;
      const centerPulse = Math.sin(timeSec * 14.0) > 0.45;

      if (sirenActive) {
        if (this.mats.sirenL) this.mats.sirenL.emissiveIntensity = leftBurst ? 18.0 : 1.4;
        if (this.mats.sirenR) this.mats.sirenR.emissiveIntensity = rightBurst ? 18.0 : 1.4;
        if (this.mats.sirenFrontL) this.mats.sirenFrontL.emissiveIntensity = rightBurst ? 16.0 : 0.4;
        if (this.mats.sirenFrontR) this.mats.sirenFrontR.emissiveIntensity = leftBurst ? 16.0 : 0.4;
        if (this.mats.sirenCenter) this.mats.sirenCenter.emissiveIntensity = centerPulse ? 7.5 : 0.3;

        const anyFlash = leftBurst || rightBurst;
        this.sirenGlowLight.visible = true;
        this.sirenGlowLight.position.set(leftBurst ? -0.45 : 0.45, 1.88, -0.05);
        this.sirenGlowLight.intensity = anyFlash ? (f.tunnelFactor > 0.3 ? 42.0 : 28.0) : 4.5;
        sirenCabinFlash = anyFlash ? 0.65 : 0.12;
      } else {
        // Subtle idle patrol red tint (unlit until Siren ON!)
        if (this.mats.sirenL) this.mats.sirenL.emissiveIntensity = 0.5;
        if (this.mats.sirenR) this.mats.sirenR.emissiveIntensity = 0.5;
        if (this.mats.sirenFrontL) this.mats.sirenFrontL.emissiveIntensity = 0.1;
        if (this.mats.sirenFrontR) this.mats.sirenFrontR.emissiveIntensity = 0.1;
        if (this.mats.sirenCenter) this.mats.sirenCenter.emissiveIntensity = 0.1;
        this.sirenGlowLight.visible = false;
        this.sirenGlowLight.intensity = 0;
      }
    } else {
      this.sirenGlowLight.visible = false;
      this.sirenGlowLight.intensity = 0;
    }

    // Engine smoke when damaged
    if (crashEffects && dmg.engine > 0.25) {
      this._smokeTimer += dt;
      const interval = dmg.engine > 0.65 ? 0.065 : 0.14;
      if (this._smokeTimer >= interval) {
        this._smokeTimer = 0;
        const hoodWorld = new THREE.Vector3(0.0, isPatrol ? 0.90 : 1.08, -1.85).applyMatrix4(this.root.matrixWorld);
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

    // 6. Update Procedural Bokeh Mirrors
    const nightMix = lightingPresetId === 'night' ? 1.0 : lightingPresetId === 'dusk' ? 0.72 : 0.08;
    this.mirrorMat.uniforms.uTime.value = timeSec;
    this.mirrorMat.uniforms.uDistance.value = physics.s;
    this.mirrorMat.uniforms.uSpeed.value = Math.abs(physics.vLong);
    this.mirrorMat.uniforms.uTunnel.value = f.tunnelFactor;
    this.mirrorMat.uniforms.uSpiral.value = f.isSpiral ? 1.0 : 0.0;
    this.mirrorMat.uniforms.uNightMix.value = nightMix;
    this.mirrorMat.uniforms.uTailgateFlash.value = tailgateFlash;

    // 7. Dynamic In-Cabin Sweeping Light & Windshield Glare + Cracks + Patrol Siren Red Bounce!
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

    const sweepCol = new THREE.Color(inTunnel ? (f.isSpiral ? 0xffa640 : 0xfff0dc) : 0xffcb88);
    if (sirenCabinFlash > 0.35) {
      sweepCol.lerp(new THREE.Color(0xff1428), 0.75);
    } else if (tailgateFlash > 0.4) {
      sweepCol.setHex(0xe8f2ff);
    } else if (leadRedFactor > 0.15) {
      sweepCol.lerp(new THREE.Color(0xff2418), Math.min(0.85, leadRedFactor * 0.7));
    }

    const sweepZ = tailgateFlash > 0.4 ? -0.35 : THREE.MathUtils.lerp(-1.55, 0.25, lampPhase);
    this.cabinSweepLight.position.set(0.22, isPatrol ? 1.32 : 1.62, sweepZ);
    this.cabinSweepLight.color.copy(sweepCol);

    const activeDarkEnv = Math.max(f.tunnelFactor, nightMix);
    this.cabinSweepLight.intensity = isCockpit
      ? (sweepEnv * 1.15 + leadRedFactor * 0.75 + tailgateFlash * 1.6 + sirenCabinFlash * 1.4) * activeDarkEnv
      : 0.0;
    this.cabinSweepLight.visible = this.cabinSweepLight.intensity > 0.02;
    this.dashGlowLight.intensity = isCockpit ? 0.18 * activeDarkEnv : 0.0;
    this.dashGlowLight.visible = this.dashGlowLight.intensity > 0.01;

    this.windshieldMat.uniforms.uCockpitActive.value = isCockpit ? 1.0 : 0.0;
    this.windshieldMat.uniforms.uLampGlare.value = (sweepEnv * 0.65 + leadRedFactor * 0.45 + sirenCabinFlash * 0.35) * activeDarkEnv;
    this.windshieldMat.uniforms.uGlareColor.value.copy(sweepCol);
    this.windshieldMat.uniforms.uGlarePos.value.set(
      0.52 + Math.sin(physics.s * 0.03) * 0.14,
      THREE.MathUtils.lerp(0.62, 0.95, lampPhase)
    );
    this.windshieldMat.uniforms.uCrackIntensity.value = dmg.windshield;
  }

  getCameraPose(mode, physics, timeSec, orbitAngle = 0) {
    const pos = new THREE.Vector3();
    const lookAt = new THREE.Vector3();
    const up = new THREE.Vector3(0, 1, 0);
    const isPatrol = this.vehicleType === 'patrol';

    this.root.updateMatrixWorld(true);
    const bodyRef = this.chassis || this.root;

    if (mode === 'cockpit') {
      const speedNorm = Math.min(1.0, physics.speedKmh / 140);
      const vibX = Math.sin(timeSec * 37.0) * 0.0018 * speedNorm;
      const vibY = (Math.cos(timeSec * 49.0) * 0.0024 + Math.sin(timeSec * 23.0) * 0.0014) * speedNorm;

      const latG = THREE.MathUtils.clamp(-physics.accelLat / 9.81, -1.0, 1.0);
      const longG = THREE.MathUtils.clamp(physics.accelLong / 9.81, -1.0, 1.0);
      const headShiftX = latG * 0.036;
      const headShiftZ = longG * 0.042;
      const headShiftY = longG * 0.014;

      if (isPatrol) {
        // Authentic RHD 220 Crown Patrol Car driver eye-point (sporty low sedan seating!)
        pos.set(0.38 + headShiftX + vibX, 1.16 + headShiftY + vibY, 0.04 + headShiftZ).applyMatrix4(bodyRef.matrixWorld);
        lookAt.set(0.34 + headShiftX * 4.5, 0.94 + longG * 0.45, -22.0).applyMatrix4(bodyRef.matrixWorld);
      } else {
        // Authentic RHD 40-Series Alphard commanding minivan seating
        pos.set(0.42 + headShiftX + vibX, 1.35 + headShiftY + vibY, -0.03 + headShiftZ).applyMatrix4(bodyRef.matrixWorld);
        lookAt.set(0.36 + headShiftX * 4.5, 1.04 + longG * 0.45, -22.0).applyMatrix4(bodyRef.matrixWorld);
      }

      const headRoll = -latG * 0.028;
      up.set(Math.sin(headRoll), Math.cos(headRoll), 0).transformDirection(bodyRef.matrixWorld).normalize();
    } else if (mode === 'hood') {
      pos.set(0.0, isPatrol ? 1.18 : 1.44, -0.85).applyMatrix4(bodyRef.matrixWorld);
      lookAt.set(0.0, isPatrol ? 1.02 : 1.22, -30.0).applyMatrix4(bodyRef.matrixWorld);
    } else if (mode === 'bumper') {
      pos.set(0.0, isPatrol ? 0.58 : 0.72, -2.55).applyMatrix4(bodyRef.matrixWorld);
      lookAt.set(0.0, isPatrol ? 0.64 : 0.78, -32.0).applyMatrix4(bodyRef.matrixWorld);
    } else if (mode === 'orbit') {
      const r = 6.9;
      const ox = Math.sin(orbitAngle) * r;
      const oz = Math.cos(orbitAngle) * r;
      pos.set(ox, isPatrol ? 1.85 : 2.15, oz).applyMatrix4(this.root.matrixWorld);
      lookAt.set(0, isPatrol ? 0.85 : 1.05, 0).applyMatrix4(this.root.matrixWorld);
    } else {
      const speedRatio = Math.min(1, physics.speedKmh / 180);
      const longG = THREE.MathUtils.clamp(physics.accelLong / 9.81, -1.0, 1.0);
      const backDist = (isPatrol ? 5.85 : 6.25) + speedRatio * 0.85 + longG * 0.42;
      const height = (isPatrol ? 1.88 : 2.10) - speedRatio * 0.12 - longG * 0.08;
      const sideSwing = -physics.steerInput * 0.52 - physics.yawRate * 0.42;
      const vibY = Math.sin(timeSec * 41.0) * 0.008 * speedRatio;
      pos.set(sideSwing, height + vibY, backDist).applyMatrix4(this.root.matrixWorld);
      lookAt.set(0, (isPatrol ? 1.05 : 1.24) + physics.bodyPitch * 2.2, -12.0).applyMatrix4(this.root.matrixWorld);
    }

    return { pos, lookAt, up };
  }
}
