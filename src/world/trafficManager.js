import * as THREE from 'three';

/**
 * Realistic Japanese Shuto Expressway AI Traffic Manager + Aggressive Road-Rage Drivers (煽り運転車両):
 *  - Normal Tokyo traffic: Crown Sedans, Tokyo Taxis, HiAce Vans, 4-Ton Box Trucks
 *  - Rear Aggressor (後方煽り車): Black VIP sports sedan that closes right up to your rear bumper (8-12m),
 *    shadows your lane, weaves impatiently, flashes rapid double high-beams (パッシング!), & double-honks!
 *  - Front Aggressor (前方割込み・ブレーキ煽り車): Black sports sedan that overtakes, cuts sharply in front of
 *    your Alphard, slams its brakes with blazing crimson brake lamps, and weaves to block before blasting off!
 */

export class TrafficManager {
  constructor(scene, spline, templates) {
    this.scene = scene;
    this.spline = spline;
    this.templates = templates;
    this.vehicles = [];
    this.group = new THREE.Group();
    this.scene.add(this.group);

    // Live status exported for Cockpit Mirror flash, Cabin light, HUD warning, & Minimap radar
    this.tailgateFlashIntensity = 0; // 0..1 white high-beam flash from rear tailgater
    this.frontBrakeGlowIntensity = 0; // 0..1 red brake-check flash from front aggressor
    this.activeAlert = null; // null | 'rear' | 'front'

    this._spawnFleet(24);
    this._spawnAggressors();
  }

  _spawnFleet(count) {
    const types = [
      { key: 'sedan', length: 4.8, width: 1.82, baseSpeed: 26.5, lanePref: 1 },
      { key: 'taxi', length: 4.8, width: 1.82, baseSpeed: 24.5, lanePref: 0 },
      { key: 'van', length: 4.7, width: 1.78, baseSpeed: 22.5, lanePref: -1 },
      { key: 'truck', length: 7.0, width: 2.26, baseSpeed: 19.5, lanePref: -1 },
    ];
    const bodyPalette = [0xe8eaed, 0x1e2228, 0x6b7280, 0x1e3a5f, 0x9ca3af, 0x3b2f2f];

    for (let i = 0; i < count; i++) {
      const spec = types[i % types.length];
      const template = this.templates[spec.key];
      if (!template) continue;

      const mesh = template.clone();
      if (spec.key === 'sedan') {
        const col = new THREE.Color(bodyPalette[i % bodyPalette.length]);
        mesh.traverse((child) => {
          if (child.isMesh && child.material && child.material.name === 'BodyPaint') {
            child.material = child.material.clone();
            child.material.color.copy(col);
          }
        });
      }

      const wheels = [];
      mesh.traverse((child) => {
        if (child.name && child.name.startsWith('Wheel')) wheels.push(child);
      });

      const s = 220 + (i * (this.spline.totalLength - 460)) / count;
      const laneIdx = spec.lanePref === -1 ? -1 : i % 3 === 0 ? 1 : 0;

      this.group.add(mesh);
      this.vehicles.push({
        mesh,
        wheels,
        type: spec.key,
        role: 'normal',
        length: spec.length,
        width: spec.width,
        s,
        laneIdx,
        lateral: 0,
        desiredSpeed: spec.baseSpeed + (i % 5) * 1.4,
        speed: spec.baseSpeed,
        wheelSpin: 0,
        whooshCooldown: 0,
      });
    }
  }

  /**
   * Spawns 2 menacing Black VIP Sedans:
   *  1) Rear Tailgater / High-Beam Flasher (starts behind player & hunts their bumper!)
   *  2) Front Cut-In & Brake-Checker (overtakes, swerves ahead, & brake-checks!)
   */
  _spawnAggressors() {
    const baseSedan = this.templates.sedan;
    if (!baseSedan) return;

    const makeAggressor = (role, startS, paintHex) => {
      const mesh = baseSedan.clone();
      let hlMat = null;
      let tlMat = null;
      const wheels = [];

      mesh.traverse((child) => {
        if (child.name && child.name.startsWith('Wheel')) wheels.push(child);
        if (!child.isMesh || !child.material) return;
        const mn = child.material.name || '';
        if (mn === 'BodyPaint') {
          child.material = new THREE.MeshPhysicalMaterial({
            color: paintHex,
            metalness: 0.45,
            roughness: 0.10,
            clearcoat: 1.0,
            clearcoatRoughness: 0.05,
          });
        } else if (mn === 'Traffic_Headlight') {
          child.material = child.material.clone();
          hlMat = child.material;
        } else if (mn === 'Traffic_Taillight') {
          child.material = child.material.clone();
          tlMat = child.material;
        }
      });

      // Dynamic high-beam flash light on rear aggressor / crimson brake-check light on front aggressor!
      const beamLight = new THREE.PointLight(
        role === 'aggressor_rear' ? 0xf5f8ff : 0xff1a12,
        0,
        role === 'aggressor_rear' ? 28 : 22,
        1.7
      );
      beamLight.position.set(0, 0.85, role === 'aggressor_rear' ? -2.65 : 2.65);
      beamLight.visible = false;
      mesh.add(beamLight);

      this.group.add(mesh);
      this.vehicles.push({
        mesh,
        wheels,
        type: 'sedan',
        role,
        hlMat,
        tlMat,
        beamLight,
        length: 4.85,
        width: 1.84,
        s: startS,
        laneIdx: 0,
        lateral: 0,
        desiredSpeed: 32,
        speed: 24,
        wheelSpin: 0,
        whooshCooldown: 0,
        // Aggressor AI state machine
        phase: role === 'aggressor_rear' ? 'approach' : 'stalk',
        phaseTimer: 0,
        honkCooldown: 2.0,
        flashPhase: 0,
        weavePhase: 0,
      });
    };

    // Rear tailgater starts 42m behind player on Bayshore (appears right away after launch!)
    makeAggressor('aggressor_rear', 18, 0x090a0f);
    // Front cut-in brake-checker starts 115m ahead (engages smoothly once cruising!)
    makeAggressor('aggressor_front', 175, 0x161820);
  }

  _updateRearAggressor(v, dt, playerPhysics, audioEngine, timeSec) {
    const f = this.spline.getFrameAt(v.s);
    const maxLat = f.halfWidth - 1.25;
    const gap = playerPhysics.s - v.s; // positive = aggressor is BEHIND player
    v.phaseTimer += dt;
    v.honkCooldown = Math.max(0, v.honkCooldown - dt);
    v.weavePhase += dt * 2.8;

    // Teleport smoothly behind player if player jumped sections or fell way behind/ahead
    if (gap > 260 || gap < -120) {
      v.s = Math.max(12, playerPhysics.s - 58);
      v.lateral = THREE.MathUtils.clamp(playerPhysics.lateral, -maxLat, maxLat);
      v.speed = Math.max(18, playerPhysics.vLong + 8);
      v.phase = 'approach';
      v.phaseTimer = 0;
    }

    let flashAmt = 0;
    const playerSpeed = Math.max(8, playerPhysics.vLong);

    if (v.phase === 'approach') {
      // Hunt right up behind Alphard's bumper!
      const targetLat = THREE.MathUtils.clamp(playerPhysics.lateral, -maxLat, maxLat);
      v.lateral += (targetLat - v.lateral) * Math.min(1, dt * 3.5);
      const desiredGap = 9.5;
      const catchSpd = playerSpeed + THREE.MathUtils.clamp((gap - desiredGap) * 0.65, -4, 15);
      v.speed += (catchSpd - v.speed) * Math.min(1, dt * 3.8);

      if (gap < 17 && gap > 5.5) {
        v.phase = 'tailgate';
        v.phaseTimer = 0;
      }
    } else if (v.phase === 'tailgate') {
      // Menacing close tailgating (8.5m - 10.5m) with slight impatient left-right weaving & rapid パッシング!
      const weave = Math.sin(v.weavePhase) * 0.52;
      const targetLat = THREE.MathUtils.clamp(playerPhysics.lateral + weave, -maxLat, maxLat);
      v.lateral += (targetLat - v.lateral) * Math.min(1, dt * 4.5);

      const desiredGap = 8.8;
      const matchSpd = playerSpeed + THREE.MathUtils.clamp((gap - desiredGap) * 1.4, -10, 14);
      v.speed += (Math.max(4, matchSpd) - v.speed) * Math.min(1, dt * 6.0);

      // Rapid double high-beam flashing (パッシング: two sharp flashes every ~2.1s!)
      const cyc = (timeSec * 1.0) % 2.1;
      if ((cyc > 0.15 && cyc < 0.30) || (cyc > 0.40 && cyc < 0.56)) {
        flashAmt = 1.0;
      }

      // Impatient double-honk if tailgating closely for > 2.5s!
      if (v.phaseTimer > 2.5 && v.honkCooldown <= 0 && gap < 14 && gap > 5) {
        v.honkCooldown = 6.5;
        if (audioEngine) audioEngine.triggerAggressorHorn(gap);
      }

      // After ~9s of tailgating, aggressively swerve into adjacent lane and blast past!
      if (v.phaseTimer > 9.0) {
        v.phase = 'pass';
        v.phaseTimer = 0;
        v.passSide = playerPhysics.lateral > 0 ? -1 : 1;
      }
    } else if (v.phase === 'pass') {
      const passLat = THREE.MathUtils.clamp(playerPhysics.lateral + v.passSide * 3.4, -maxLat, maxLat);
      v.lateral += (passLat - v.lateral) * Math.min(1, dt * 4.2);
      const passSpd = Math.min(52, playerSpeed + 12.5);
      v.speed += (passSpd - v.speed) * Math.min(1, dt * 3.5);

      if (gap < -55 || v.phaseTimer > 7.5) {
        // Reset back behind for next encounter later along the route
        v.s = Math.max(12, playerPhysics.s - 95);
        v.phase = 'approach';
        v.phaseTimer = 0;
      }
    }

    // Never physically clip through the rear of the player's Alphard
    if (gap > 0 && gap < 6.4 && Math.abs(v.lateral - playerPhysics.lateral) < 1.9) {
      v.s = playerPhysics.s - 6.4;
      v.speed = Math.min(v.speed, playerPhysics.vLong);
    }

    v.s += v.speed * dt;
    if (v.s > this.spline.totalLength - 40) v.s = 20;

    // Apply blazing high-beam visual & mirror flash!
    if (v.hlMat) v.hlMat.emissiveIntensity = flashAmt > 0.5 ? 24.0 : 9.0;
    if (v.beamLight) {
      v.beamLight.intensity = flashAmt > 0.5 ? 65.0 : 12.0;
      v.beamLight.visible = gap > 3 && gap < 38;
    }

    if (v.phase === 'tailgate' && gap > 4 && gap < 22) {
      this.activeAlert = 'rear';
      this.tailgateFlashIntensity = Math.max(this.tailgateFlashIntensity, flashAmt);
    }
  }

  _updateFrontAggressor(v, dt, playerPhysics, audioEngine, timeSec) {
    const f = this.spline.getFrameAt(v.s);
    const maxLat = f.halfWidth - 1.25;
    const aheadDist = v.s - playerPhysics.s; // positive = aggressor is AHEAD of player
    v.phaseTimer += dt;
    v.weavePhase += dt * 3.2;

    // Keep within active encounter zone if player teleports or leaves them behind
    if (aheadDist < -90 || aheadDist > 340) {
      v.s = Math.min(this.spline.totalLength - 180, playerPhysics.s + 135);
      v.lateral = THREE.MathUtils.clamp(playerPhysics.lateral > 0 ? -2.2 : 2.2, -maxLat, maxLat);
      v.speed = Math.max(16, playerPhysics.vLong + 2);
      v.phase = 'stalk';
      v.phaseTimer = 0;
    }

    let brakeBlaze = 0;
    const playerSpeed = Math.max(10, playerPhysics.vLong);

    if (v.phase === 'stalk') {
      // Hold slightly ahead in adjacent lane until player closes within 28m
      const side = playerPhysics.lateral >= 0 ? -1 : 1;
      const waitLat = THREE.MathUtils.clamp(playerPhysics.lateral + side * 3.3, -maxLat, maxLat);
      v.lateral += (waitLat - v.lateral) * Math.min(1, dt * 2.5);
      const targetSpd = aheadDist > 42 ? Math.max(14, playerSpeed - 4.5) : playerSpeed + 1.5;
      v.speed += (targetSpd - v.speed) * Math.min(1, dt * 2.5);

      if (aheadDist > 12 && aheadDist < 28 && playerSpeed > 12) {
        v.phase = 'cut_in';
        v.phaseTimer = 0;
      }
    } else if (v.phase === 'cut_in') {
      // Sharp aggressive swerve right in front of Alphard's nose!
      const targetLat = THREE.MathUtils.clamp(playerPhysics.lateral, -maxLat, maxLat);
      v.lateral += (targetLat - v.lateral) * Math.min(1, dt * 5.8);
      v.speed += (playerSpeed + 0.5 - v.speed) * Math.min(1, dt * 4.0);

      if (Math.abs(v.lateral - playerPhysics.lateral) < 0.75 || v.phaseTimer > 1.3) {
        v.phase = 'brake_check';
        v.phaseTimer = 0;
      }
    } else if (v.phase === 'brake_check') {
      // Slam brakes (ブレーキ煽り!) & weave slightly to intimidate/block!
      const weave = Math.sin(v.weavePhase) * 0.45;
      const targetLat = THREE.MathUtils.clamp(playerPhysics.lateral + weave, -maxLat, maxLat);
      v.lateral += (targetLat - v.lateral) * Math.min(1, dt * 4.0);

      // Pulse hard brake-check drops for ~4.2 seconds (never coming to dead stop on highway!)
      const brakePulse = v.phaseTimer < 1.3 || (v.phaseTimer > 2.2 && v.phaseTimer < 3.4);
      if (brakePulse && aheadDist > 8.5) {
        brakeBlaze = 1.0;
        const slowTarget = Math.max(11.0, playerSpeed * 0.62);
        v.speed += (slowTarget - v.speed) * Math.min(1, dt * 5.5);
      } else {
        v.speed += (playerSpeed + 1.5 - v.speed) * Math.min(1, dt * 3.0);
      }

      if (v.phaseTimer > 5.0 || aheadDist < -10) {
        v.phase = 'flee';
        v.phaseTimer = 0;
      }
    } else if (v.phase === 'flee') {
      // Floor it away into another lane before cycling again further down the expressway!
      const fleeSpd = Math.min(48, playerSpeed + 11.0);
      v.speed += (fleeSpd - v.speed) * Math.min(1, dt * 2.8);
      if (v.phaseTimer > 8.0 || aheadDist > 165) {
        v.phase = 'stalk';
        v.phaseTimer = 0;
      }
    }

    // Prevent harsh overlap if player is right on their bumper
    if (aheadDist > 0 && aheadDist < 6.4 && Math.abs(v.lateral - playerPhysics.lateral) < 1.9) {
      v.s = playerPhysics.s + 6.4;
      v.speed = Math.max(v.speed, playerPhysics.vLong * 0.92);
    }

    v.s += v.speed * dt;
    if (v.s > this.spline.totalLength - 40) v.s = 120;

    if (v.tlMat) v.tlMat.emissiveIntensity = brakeBlaze > 0.5 ? 20.0 : 6.0;
    if (v.beamLight) {
      v.beamLight.intensity = brakeBlaze > 0.5 ? 36.0 : 0.0;
      v.beamLight.visible = brakeBlaze > 0.5 && aheadDist > 4 && aheadDist < 34;
    }

    if ((v.phase === 'cut_in' || v.phase === 'brake_check') && aheadDist > 4 && aheadDist < 32) {
      this.activeAlert = 'front';
      this.frontBrakeGlowIntensity = Math.max(this.frontBrakeGlowIntensity, brakeBlaze);
    }
  }

  update(dt, playerPhysics, audioEngine, timeSec = 0) {
    const rotMat = new THREE.Matrix4();

    // Reset per-frame aggressor telemetry
    this.tailgateFlashIntensity = 0;
    this.frontBrakeGlowIntensity = 0;
    this.activeAlert = null;

    // Sort normal vehicles by arc-length s for smooth car-following speed adaptation
    const normals = this.vehicles.filter((v) => v.role === 'normal');
    normals.sort((a, b) => a.s - b.s);

    for (let i = 0; i < normals.length; i++) {
      const v = normals[i];
      const f = this.spline.getFrameAt(v.s);

      const isTwoLane = f.halfWidth < 5.35;
      const targetLat = isTwoLane ? (v.laneIdx <= 0 ? -2.1 : 2.1) : v.laneIdx * 3.45;
      v.lateral += (targetLat - v.lateral) * Math.min(1, dt * 2.5);

      let targetSpd = v.desiredSpeed;
      if (v.s > 5950 && v.s < 7460) {
        targetSpd = Math.min(targetSpd, 13.5);
      } else if (v.s > 2550 && v.s < 3120) {
        targetSpd = Math.min(targetSpd, 19.5);
      }

      for (let j = i + 1; j < normals.length; j++) {
        const ahead = normals[j];
        const gap = ahead.s - v.s;
        if (gap > 55) break;
        if (Math.abs(ahead.lateral - v.lateral) < 2.2) {
          if (gap < 28) {
            targetSpd = Math.min(targetSpd, ahead.speed * Math.max(0.3, (gap - 8) / 20));
          }
          break;
        }
      }

      const gapPlayer = playerPhysics.s - v.s;
      if (gapPlayer > 4 && gapPlayer < 32 && Math.abs(playerPhysics.lateral - v.lateral) < 2.3) {
        targetSpd = Math.min(targetSpd, Math.max(0, playerPhysics.vLong * 0.9));
      }

      const accel = targetSpd > v.speed ? 2.6 : 5.8;
      v.speed += (targetSpd - v.speed) * Math.min(1, dt * accel);
      v.s += v.speed * dt;

      if (v.s > this.spline.totalLength - 80) v.s = 80;
      const distFromPlayer = v.s - playerPhysics.s;
      if (distFromPlayer < -450) {
        v.s = Math.min(this.spline.totalLength - 120, playerPhysics.s + 520 + Math.random() * 480);
      } else if (distFromPlayer > 1400 && playerPhysics.s < this.spline.totalLength - 600) {
        v.s = Math.max(60, playerPhysics.s + 220 + Math.random() * 550);
      }
    }

    // Update Aggressive Road-Rage Drivers (Rear Tailgater & Front Cut-In Brake-Checker!)
    for (let i = 0; i < this.vehicles.length; i++) {
      const v = this.vehicles[i];
      if (v.role === 'aggressor_rear') {
        this._updateRearAggressor(v, dt, playerPhysics, audioEngine, timeSec);
      } else if (v.role === 'aggressor_front') {
        this._updateFrontAggressor(v, dt, playerPhysics, audioEngine, timeSec);
      }

      // Place vehicle on banked 3D road deck
      const nf = this.spline.getFrameAt(v.s);
      v.mesh.position.copy(nf.position).addScaledVector(nf.right, v.lateral);
      rotMat.makeBasis(nf.right, nf.up, nf.tangent.clone().negate());
      v.mesh.quaternion.setFromRotationMatrix(rotMat);

      v.wheelSpin += (v.speed / 0.36) * dt;
      for (let w = 0; w < v.wheels.length; w++) {
        v.wheels[w].rotation.x = -v.wheelSpin;
      }

      // Close overtake Doppler air whoosh trigger
      v.whooshCooldown = Math.max(0, v.whooshCooldown - dt);
      const dsPlayer = Math.abs(v.s - playerPhysics.s);
      const dlPlayer = Math.abs(v.lateral - playerPhysics.lateral);
      const relSpeed = Math.abs(playerPhysics.vLong - v.speed);
      if (dsPlayer < 4.5 && dlPlayer < 4.8 && relSpeed > 6.5 && v.whooshCooldown <= 0) {
        v.whooshCooldown = 2.4;
        if (audioEngine) audioEngine.triggerPassingWhoosh(relSpeed, nf.tunnelFactor);
      }
    }
  }
}
