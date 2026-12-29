import * as THREE from 'three';

/**
 * Realistic Japanese Shuto Expressway AI Traffic + Aggressive Road-Rage Drivers + Counter-Retaliation System!
 *  - Rear Aggressor (後方煽り車): Closes up to your bumper, flashes high-beams (パッシング) & double-honks,
 *    then blasts past — becoming a catchable RETALIATION TARGET!
 *  - Front Aggressor (前方割込み・ブレーキ煽り車): Cuts sharply ahead & brake-checks you — becoming a RETALIATION TARGET!
 *  - Retaliation / Counter-Tailgating (煽り返し・報復):
 *      Catch up behind a provoked aggressor and pressure them (close tailgating, high-beam flashing, horn,
 *      or overtaking + brake-checking). Their panic gauge fills -> they flash apology hazards (ハザード謝罪),
 *      swerve defeated to the left shoulder lane, and yield!
 *      In Auto-Drive (LTA) mode, your Alphard automatically locks onto them, flashes high-beams & honks to force surrender!
 */

export class TrafficManager {
  constructor(scene, spline, templates) {
    this.scene = scene;
    this.spline = spline;
    this.templates = templates;
    this.vehicles = [];
    this.group = new THREE.Group();
    this.scene.add(this.group);

    // Live status exported for Cockpit Mirrors, Cabin light, HUD warning, Auto-Retaliation, & Radar
    this.tailgateFlashIntensity = 0;
    this.frontBrakeGlowIntensity = 0;
    this.activeAlert = null; // null | 'rear' | 'front' | 'retaliating' | 'retaliated'
    this.retaliationTarget = null; // Current provoked aggressor vehicle ahead that can be counter-tailgated!
    this.retaliationProgress = 0; // 0..1 fear/surrender gauge of target
    this.retaliatedToastTimer = 0;

    this._spawnFleet(22);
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

      const s = 240 + (i * (this.spline.totalLength - 480)) / count;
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
        desiredSpeed: 34,
        speed: 24,
        wheelSpin: 0,
        whooshCooldown: 0,
        phase: role === 'aggressor_rear' ? 'approach' : 'stalk',
        phaseTimer: 0,
        honkCooldown: 2.0,
        weavePhase: 0,
        // Retaliation state (煽り返し・報復!)
        provoked: false,
        panicLevel: 0, // 0 -> 1 triggers apology hazard surrender!
      });
    };

    makeAggressor('aggressor_rear', 20, 0x090a0f);
    makeAggressor('aggressor_front', 165, 0x161820);
  }

  /**
   * Evaluates whether the player (manually or via Auto-Drive Retaliation) is counter-tailgating,
   * flashing high-beams, honking, or brake-checking a provoked aggressor!
   */
  _evaluateRetaliation(v, dt, playerPhysics, playerActions, timeSec) {
    if (!v.provoked || v.phase === 'yielded') return false;

    const aheadDist = v.s - playerPhysics.s; // >0 = target is AHEAD of Alphard
    const latDiff = Math.abs(v.lateral - playerPhysics.lateral);

    // 1) Counter-tailgating from behind (5m - 30m behind aggressor in same lane!)
    let pressure = 0;
    if (aheadDist > 4.5 && aheadDist < 32.0 && latDiff < 2.6) {
      if (aheadDist < 18.0) pressure += 0.28; // close counter-tailgating intimidation!
      if (playerActions.flashing) pressure += 0.55; // high-beam パッシング!
      if (playerActions.honking) pressure += 0.50; // horn blast!
      if (playerPhysics.overboostActive) pressure += 0.35; // roaring up in Jet Overboost!
    }

    // 2) Counter brake-check right in front of aggressor (-24m to -5m, player braking!)
    if (aheadDist < -5.0 && aheadDist > -24.0 && latDiff < 2.4 && playerPhysics.brake > 0.35) {
      pressure += 0.72;
    }

    if (pressure > 0.05) {
      v.panicLevel = Math.min(1.0, v.panicLevel + pressure * dt);
      // Target nervously swerves/twitches slightly under your pressure!
      v.weavePhase += dt * 4.5;
      this.activeAlert = 'retaliating';
      this.retaliationProgress = Math.max(this.retaliationProgress, v.panicLevel);

      if (v.panicLevel >= 1.0) {
        v.phase = 'yielded';
        v.phaseTimer = 0;
        v.provoked = false;
        this.retaliatedToastTimer = 4.2;
        return true;
      }
    } else {
      v.panicLevel = Math.max(0, v.panicLevel - dt * 0.08);
    }

    // Register as active retaliation target if ahead within 120m
    if (aheadDist > 3.0 && aheadDist < 120.0 && !this.retaliationTarget) {
      this.retaliationTarget = v;
    }
    return false;
  }

  _updateYieldedState(v, dt, playerPhysics, timeSec) {
    const f = this.spline.getFrameAt(v.s);
    const leftShoulder = -(f.halfWidth - 1.35);
    // Swerve submissively to the far-left lane and slow down defeated!
    v.lateral += (leftShoulder - v.lateral) * Math.min(1, dt * 3.8);
    const slowSpd = Math.min(15.5, Math.max(10.0, playerPhysics.vLong * 0.45));
    v.speed += (slowSpd - v.speed) * Math.min(1, dt * 4.0);
    v.s += v.speed * dt;
    if (v.s > this.spline.totalLength - 40) v.s = 30;

    // Flash apology hazards (謝罪ハザード!) on rear tail lamps!
    const hazardOn = Math.floor(timeSec / 0.32) % 2 === 0;
    if (v.tlMat) {
      v.tlMat.color.setHex(hazardOn ? 0xff9900 : 0x850505);
      v.tlMat.emissive.setHex(hazardOn ? 0xff8800 : 0xff0a05);
      v.tlMat.emissiveIntensity = hazardOn ? 14.0 : 2.5;
    }
    if (v.beamLight) {
      v.beamLight.color.setHex(0xff8800);
      v.beamLight.intensity = hazardOn ? 16.0 : 0.0;
      v.beamLight.visible = hazardOn;
    }

    v.phaseTimer += dt;
    // After 10 seconds (once you've roared past victorious!), reset them cleanly for a future encounter!
    if (v.phaseTimer > 10.0 || playerPhysics.s - v.s > 130) {
      v.panicLevel = 0;
      v.provoked = false;
      if (v.tlMat) {
        v.tlMat.color.setHex(0xd80505);
        v.tlMat.emissive.setHex(0xff0a05);
      }
      if (v.role === 'aggressor_rear') {
        v.s = Math.max(12, playerPhysics.s - 85);
        v.phase = 'approach';
      } else {
        v.s = Math.min(this.spline.totalLength - 180, playerPhysics.s + 160);
        v.phase = 'stalk';
      }
      v.phaseTimer = 0;
    }
  }

  _updateRearAggressor(v, dt, playerPhysics, audioEngine, timeSec, playerActions) {
    if (v.phase === 'yielded') {
      this._updateYieldedState(v, dt, playerPhysics, timeSec);
      return;
    }

    const f = this.spline.getFrameAt(v.s);
    const maxLat = f.halfWidth - 1.25;
    const gap = playerPhysics.s - v.s; // >0 = behind player
    v.phaseTimer += dt;
    v.honkCooldown = Math.max(0, v.honkCooldown - dt);
    v.weavePhase += dt * 2.8;

    if (gap > 260 || gap < -180) {
      v.s = Math.max(12, playerPhysics.s - 58);
      v.lateral = THREE.MathUtils.clamp(playerPhysics.lateral, -maxLat, maxLat);
      v.speed = Math.max(18, playerPhysics.vLong + 8);
      v.phase = 'approach';
      v.phaseTimer = 0;
      v.provoked = false;
      v.panicLevel = 0;
    }

    let flashAmt = 0;
    const playerSpeed = Math.max(8, playerPhysics.vLong);

    if (v.phase === 'approach') {
      const targetLat = THREE.MathUtils.clamp(playerPhysics.lateral, -maxLat, maxLat);
      v.lateral += (targetLat - v.lateral) * Math.min(1, dt * 3.5);
      const desiredGap = 9.5;
      const catchSpd = playerSpeed + THREE.MathUtils.clamp((gap - desiredGap) * 0.65, -4, 18);
      v.speed += (catchSpd - v.speed) * Math.min(1, dt * 3.8);

      if (gap < 17 && gap > 5.5) {
        v.phase = 'tailgate';
        v.phaseTimer = 0;
        v.provoked = true; // Now eligible for retaliation!
      }
    } else if (v.phase === 'tailgate') {
      const weave = Math.sin(v.weavePhase) * 0.52;
      const targetLat = THREE.MathUtils.clamp(playerPhysics.lateral + weave, -maxLat, maxLat);
      v.lateral += (targetLat - v.lateral) * Math.min(1, dt * 4.5);

      const desiredGap = 8.8;
      const matchSpd = playerSpeed + THREE.MathUtils.clamp((gap - desiredGap) * 1.4, -10, 16);
      v.speed += (Math.max(4, matchSpd) - v.speed) * Math.min(1, dt * 6.0);

      const cyc = (timeSec * 1.0) % 2.1;
      if ((cyc > 0.15 && cyc < 0.30) || (cyc > 0.40 && cyc < 0.56)) flashAmt = 1.0;

      if (v.phaseTimer > 2.2 && v.honkCooldown <= 0 && gap < 14 && gap > 5) {
        v.honkCooldown = 6.0;
        if (audioEngine) audioEngine.triggerAggressorHorn(gap);
      }

      // Check if player retaliates with a brake-check right now!
      if (this._evaluateRetaliation(v, dt, playerPhysics, playerActions, timeSec)) return;

      // After ~7s of tailgating, aggressively pass the Alphard so player can chase & retaliate!
      if (v.phaseTimer > 7.0) {
        v.phase = 'pass';
        v.phaseTimer = 0;
        v.passSide = playerPhysics.lateral > 0 ? -1 : 1;
      }
    } else if (v.phase === 'pass') {
      const passLat = THREE.MathUtils.clamp(playerPhysics.lateral + v.passSide * 3.2, -maxLat, maxLat);
      v.lateral += (passLat - v.lateral) * Math.min(1, dt * 4.0);
      // Pull ~30m ahead at a catchable speed (~120-165 km/h) so player can chase & counter-tailgate them!
      const ahead = -gap;
      const cruiseCap = Math.min(48, Math.max(30, playerSpeed + (ahead < 28 ? 11 : -2)));
      v.speed += (cruiseCap - v.speed) * Math.min(1, dt * 3.0);

      if (this._evaluateRetaliation(v, dt, playerPhysics, playerActions, timeSec)) return;

      if (v.phaseTimer > 14.0 && v.panicLevel < 0.1) {
        v.s = Math.max(12, playerPhysics.s - 85);
        v.phase = 'approach';
        v.phaseTimer = 0;
        v.provoked = false;
      }
    }

    if (gap > 0 && gap < 6.4 && Math.abs(v.lateral - playerPhysics.lateral) < 1.9) {
      v.s = playerPhysics.s - 6.4;
      v.speed = Math.min(v.speed, playerPhysics.vLong);
    }

    v.s += v.speed * dt;
    if (v.s > this.spline.totalLength - 40) v.s = 20;

    if (v.hlMat) v.hlMat.emissiveIntensity = flashAmt > 0.5 ? 24.0 : 9.0;
    if (v.beamLight) {
      v.beamLight.color.setHex(0xf5f8ff);
      v.beamLight.intensity = flashAmt > 0.5 ? 65.0 : 12.0;
      v.beamLight.visible = gap > 3 && gap < 38;
    }

    if (v.phase === 'tailgate' && gap > 4 && gap < 22) {
      this.activeAlert = 'rear';
      this.tailgateFlashIntensity = Math.max(this.tailgateFlashIntensity, flashAmt);
    }
  }

  _updateFrontAggressor(v, dt, playerPhysics, audioEngine, timeSec, playerActions) {
    if (v.phase === 'yielded') {
      this._updateYieldedState(v, dt, playerPhysics, timeSec);
      return;
    }

    const f = this.spline.getFrameAt(v.s);
    const maxLat = f.halfWidth - 1.25;
    const aheadDist = v.s - playerPhysics.s;
    v.phaseTimer += dt;
    v.weavePhase += dt * 3.2;

    if (aheadDist < -90 || aheadDist > 340) {
      v.s = Math.min(this.spline.totalLength - 180, playerPhysics.s + 135);
      v.lateral = THREE.MathUtils.clamp(playerPhysics.lateral > 0 ? -2.2 : 2.2, -maxLat, maxLat);
      v.speed = Math.max(16, playerPhysics.vLong + 2);
      v.phase = 'stalk';
      v.phaseTimer = 0;
      v.provoked = false;
      v.panicLevel = 0;
    }

    let brakeBlaze = 0;
    const playerSpeed = Math.max(10, playerPhysics.vLong);

    if (v.phase === 'stalk') {
      const side = playerPhysics.lateral >= 0 ? -1 : 1;
      const waitLat = THREE.MathUtils.clamp(playerPhysics.lateral + side * 3.3, -maxLat, maxLat);
      v.lateral += (waitLat - v.lateral) * Math.min(1, dt * 2.5);
      const targetSpd = aheadDist > 42 ? Math.max(14, playerSpeed - 4.5) : playerSpeed + 1.5;
      v.speed += (targetSpd - v.speed) * Math.min(1, dt * 2.5);

      if (aheadDist > 12 && aheadDist < 30 && playerSpeed > 12) {
        v.phase = 'cut_in';
        v.phaseTimer = 0;
        v.provoked = true; // Provoked -> player/Auto-Drive can retaliate!
      }
    } else if (v.phase === 'cut_in') {
      const targetLat = THREE.MathUtils.clamp(playerPhysics.lateral, -maxLat, maxLat);
      v.lateral += (targetLat - v.lateral) * Math.min(1, dt * 5.8);
      v.speed += (playerSpeed + 0.5 - v.speed) * Math.min(1, dt * 4.0);

      if (Math.abs(v.lateral - playerPhysics.lateral) < 0.75 || v.phaseTimer > 1.3) {
        v.phase = 'brake_check';
        v.phaseTimer = 0;
      }
    } else if (v.phase === 'brake_check') {
      const weave = Math.sin(v.weavePhase) * 0.45;
      const targetLat = THREE.MathUtils.clamp(playerPhysics.lateral + weave, -maxLat, maxLat);
      v.lateral += (targetLat - v.lateral) * Math.min(1, dt * 4.0);

      const brakePulse = v.phaseTimer < 1.3 || (v.phaseTimer > 2.2 && v.phaseTimer < 3.4);
      if (brakePulse && aheadDist > 8.5) {
        brakeBlaze = 1.0;
        const slowTarget = Math.max(12.0, playerSpeed * 0.65);
        v.speed += (slowTarget - v.speed) * Math.min(1, dt * 5.5);
      } else {
        v.speed += (playerSpeed + 1.5 - v.speed) * Math.min(1, dt * 3.0);
      }

      if (this._evaluateRetaliation(v, dt, playerPhysics, playerActions, timeSec)) return;

      if (v.phaseTimer > 5.2 || aheadDist < -10) {
        v.phase = 'flee';
        v.phaseTimer = 0;
      }
    } else if (v.phase === 'flee') {
      // Runs ahead at catchable speed (~130-165 km/h) so player can chase & retaliate!
      const fleeSpd = Math.min(46, Math.max(30, playerSpeed + (aheadDist < 32 ? 8 : -2)));
      v.speed += (fleeSpd - v.speed) * Math.min(1, dt * 2.5);
      if (this._evaluateRetaliation(v, dt, playerPhysics, playerActions, timeSec)) return;

      if (v.phaseTimer > 14.0 && v.panicLevel < 0.1) {
        v.phase = 'stalk';
        v.phaseTimer = 0;
        v.provoked = false;
      }
    }

    if (aheadDist > 0 && aheadDist < 6.4 && Math.abs(v.lateral - playerPhysics.lateral) < 1.9) {
      v.s = playerPhysics.s + 6.4;
      v.speed = Math.max(v.speed, playerPhysics.vLong * 0.92);
    }

    v.s += v.speed * dt;
    if (v.s > this.spline.totalLength - 40) v.s = 120;

    if (v.tlMat) v.tlMat.emissiveIntensity = brakeBlaze > 0.5 ? 20.0 : 6.0;
    if (v.beamLight) {
      v.beamLight.color.setHex(0xff1a12);
      v.beamLight.intensity = brakeBlaze > 0.5 ? 36.0 : 0.0;
      v.beamLight.visible = brakeBlaze > 0.5 && aheadDist > 4 && aheadDist < 34;
    }

    if ((v.phase === 'cut_in' || v.phase === 'brake_check') && aheadDist > 4 && aheadDist < 32 && this.activeAlert !== 'retaliating') {
      this.activeAlert = 'front';
      this.frontBrakeGlowIntensity = Math.max(this.frontBrakeGlowIntensity, brakeBlaze);
    }
  }

  update(dt, playerPhysics, audioEngine, timeSec = 0, playerActions = { flashing: false, honking: false }) {
    const rotMat = new THREE.Matrix4();

    this.tailgateFlashIntensity = 0;
    this.frontBrakeGlowIntensity = 0;
    this.activeAlert = null;
    this.retaliationTarget = null;
    this.retaliationProgress = 0;

    if (this.retaliatedToastTimer > 0) {
      this.retaliatedToastTimer = Math.max(0, this.retaliatedToastTimer - dt);
    }

    const normals = this.vehicles.filter((v) => v.role === 'normal');
    normals.sort((a, b) => a.s - b.s);

    for (let i = 0; i < normals.length; i++) {
      const v = normals[i];
      const f = this.spline.getFrameAt(v.s);

      const isTwoLane = f.halfWidth < 5.35;
      const targetLat = isTwoLane ? (v.laneIdx <= 0 ? -2.1 : 2.1) : v.laneIdx * 3.45;
      v.lateral += (targetLat - v.lateral) * Math.min(1, dt * 2.5);

      let targetSpd = v.desiredSpeed;
      if (v.s > 5950 && v.s < 7460) targetSpd = Math.min(targetSpd, 13.5);
      else if (v.s > 2550 && v.s < 3120) targetSpd = Math.min(targetSpd, 19.5);

      for (let j = i + 1; j < normals.length; j++) {
        const ahead = normals[j];
        const gap = ahead.s - v.s;
        if (gap > 55) break;
        if (Math.abs(ahead.lateral - v.lateral) < 2.2) {
          if (gap < 28) targetSpd = Math.min(targetSpd, ahead.speed * Math.max(0.3, (gap - 8) / 20));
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

    for (let i = 0; i < this.vehicles.length; i++) {
      const v = this.vehicles[i];
      if (v.role === 'aggressor_rear') {
        this._updateRearAggressor(v, dt, playerPhysics, audioEngine, timeSec, playerActions);
      } else if (v.role === 'aggressor_front') {
        this._updateFrontAggressor(v, dt, playerPhysics, audioEngine, timeSec, playerActions);
      }

      const nf = this.spline.getFrameAt(v.s);
      v.mesh.position.copy(nf.position).addScaledVector(nf.right, v.lateral);
      rotMat.makeBasis(nf.right, nf.up, nf.tangent.clone().negate());
      v.mesh.quaternion.setFromRotationMatrix(rotMat);

      v.wheelSpin += (v.speed / 0.36) * dt;
      for (let w = 0; w < v.wheels.length; w++) {
        v.wheels[w].rotation.x = -v.wheelSpin;
      }

      v.whooshCooldown = Math.max(0, v.whooshCooldown - dt);
      const dsPlayer = Math.abs(v.s - playerPhysics.s);
      const dlPlayer = Math.abs(v.lateral - playerPhysics.lateral);
      const relSpeed = Math.abs(playerPhysics.vLong - v.speed);
      if (dsPlayer < 4.5 && dlPlayer < 4.8 && relSpeed > 6.5 && v.whooshCooldown <= 0) {
        v.whooshCooldown = 2.4;
        if (audioEngine) audioEngine.triggerPassingWhoosh(relSpeed, nf.tunnelFactor);
      }
    }

    if (this.retaliatedToastTimer > 0) {
      this.activeAlert = 'retaliated';
    }
  }
}
