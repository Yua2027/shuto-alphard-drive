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
        passSide: 1,
        // Retaliation & Crash Outcome state (煽り返し → 高架転落 / トンネル蛇行大破!)
        provoked: false,
        panicLevel: 0,
        fallY: 0,
        fallVy: 0,
        fallLatVel: 0,
        crashYaw: 0,
        crashPitch: 0,
        crashRoll: 0,
        crashYawVel: 0,
        crashPitchVel: 0,
        crashRollVel: 0,
        crashSide: 1,
        wreckHits: 0,
        launched: false,
        crashSmokeTimer: 0,
      });
    };

    makeAggressor('aggressor_rear', 20, 0x090a0f);
    makeAggressor('aggressor_front', 165, 0x161820);
    this.lastRetaliationOutcome = null; // 'fall' | 'tunnel'
  }

  /**
   * Evaluates whether the player (manually or via Auto-Drive Retaliation) is counter-tailgating,
   * flashing high-beams, honking, or brake-checking a provoked aggressor!
   * When panicLevel hits 1.0, the aggressor makes a fatal steering mistake:
   *   - On elevated viaducts -> loses control, smashes guardrail, and plummets off the expressway!
   *   - Inside tunnels -> violently snakes wall-to-wall and ends in a smoking totaled wreck!
   */
  _evaluateRetaliation(v, dt, playerPhysics, playerActions, timeSec, audioEngine = null) {
    if (!v.provoked || v.phase === 'crash_fall' || v.phase === 'crash_tunnel') return false;

    const aheadDist = v.s - playerPhysics.s; // >0 = target is AHEAD of Alphard
    const latDiff = Math.abs(v.lateral - playerPhysics.lateral);

    // 1) Counter-tailgating from behind (4.5m - 34m behind aggressor in same lane!)
    let pressure = 0;
    if (aheadDist > 4.5 && aheadDist < 34.0 && latDiff < 2.8) {
      if (aheadDist < 19.0) pressure += 0.30; // close counter-tailgating intimidation!
      if (playerActions.flashing) pressure += 0.58; // high-beam パッシング!
      if (playerActions.honking) pressure += 0.52; // horn blast!
      if (playerPhysics.overboostActive) pressure += 0.38; // roaring up in Jet Overboost!
    }

    // 2) Counter brake-check right in front of aggressor (-24m to -5m, player braking!)
    if (aheadDist < -5.0 && aheadDist > -24.0 && latDiff < 2.5 && playerPhysics.brake > 0.35) {
      pressure += 0.78;
    }

    if (pressure > 0.05) {
      v.panicLevel = Math.min(1.0, v.panicLevel + pressure * dt);
      // Target nervously swerves/twitches under your pressure!
      v.weavePhase += dt * 5.2;
      this.activeAlert = 'retaliating';
      this.retaliationProgress = Math.max(this.retaliationProgress, v.panicLevel);

      if (v.panicLevel >= 1.0) {
        const f = this.spline.getFrameAt(v.s);
        const inTunnel = f.tunnelFactor >= 0.35;
        v.phaseTimer = 0;
        v.provoked = false;
        v.fallY = 0;
        v.fallVy = 0;
        v.fallLatVel = 0;
        v.crashYaw = 0;
        v.crashPitch = 0;
        v.crashRoll = 0;
        v.crashYawVel = 0;
        v.crashPitchVel = 0;
        v.crashRollVel = 0;
        v.wreckHits = 0;
        v.launched = false;
        v.crashSmokeTimer = 0;

        if (inTunnel) {
          v.phase = 'crash_tunnel';
          v.crashSide = v.lateral >= 0 ? -1 : 1;
          this.lastRetaliationOutcome = 'tunnel';
          if (audioEngine) audioEngine.triggerPanicScreech(1.1);
        } else {
          v.phase = 'crash_fall';
          v.crashSide = v.lateral >= 0 ? 1 : -1;
          this.lastRetaliationOutcome = 'fall';
          if (audioEngine) audioEngine.triggerPanicScreech(0.95);
        }
        this.retaliatedToastTimer = 5.2;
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

  _resetAggressorAfterCrash(v, playerPhysics) {
    v.panicLevel = 0;
    v.provoked = false;
    v.fallY = 0;
    v.fallVy = 0;
    v.fallLatVel = 0;
    v.crashYaw = 0;
    v.crashPitch = 0;
    v.crashRoll = 0;
    v.crashYawVel = 0;
    v.crashPitchVel = 0;
    v.crashRollVel = 0;
    v.wreckHits = 0;
    v.launched = false;
    v.phaseTimer = 0;
    if (v.mesh) v.mesh.scale.set(1, 1, 1);
    if (v.tlMat) {
      v.tlMat.color.setHex(0xd80505);
      v.tlMat.emissive.setHex(0xff0a05);
      v.tlMat.emissiveIntensity = 6.0;
    }
    if (v.hlMat) v.hlMat.emissiveIntensity = 9.0;
    if (v.beamLight) v.beamLight.visible = false;

    if (v.role === 'aggressor_rear') {
      v.s = Math.max(12, playerPhysics.s - 95);
      v.phase = 'approach';
    } else {
      v.s = Math.min(this.spline.totalLength - 180, playerPhysics.s + 175);
      v.phase = 'stalk';
    }
  }

  /**
   * Viaduct Outcome: Aggressor over-corrects steering, slams the guardrail in a shower of sparks,
   * and tumbles OFF the elevated Shuto Expressway into Tokyo Bay / the city below!
   */
  _updateCrashFallState(v, dt, playerPhysics, audioEngine, timeSec, crashEffects) {
    const f = this.spline.getFrameAt(v.s);
    v.phaseTimer += dt;
    v.crashSmokeTimer += dt;

    const worldPos = f.position
      .clone()
      .addScaledVector(f.right, v.lateral)
      .addScaledVector(f.up, v.fallY + 0.75);

    if (!v.launched) {
      // Stage 1: Panicked counter-steer whip toward the expressway edge!
      if (v.phaseTimer < 0.28) {
        // Initial twitch wrong way then violent snap-oversteer!
        v.lateral -= v.crashSide * 4.2 * dt;
        v.crashYaw = -v.crashSide * (v.phaseTimer / 0.28) * 0.36;
        v.crashRoll = v.crashSide * 0.12;
      } else {
        const rush = 10.5 + (v.phaseTimer - 0.28) * 8.0;
        v.lateral += v.crashSide * rush * dt;
        v.crashYaw += (v.crashSide * 0.68 - v.crashYaw) * Math.min(1, dt * 8.0);
        v.crashRoll = -v.crashSide * 0.22;
      }
      v.s += Math.max(14, v.speed) * dt;
      if (v.s > this.spline.totalLength - 40) v.s = 30;

      if (crashEffects && v.crashSmokeTimer > 0.07) {
        v.crashSmokeTimer = 0;
        crashEffects.spawnSmoke(worldPos, 'steam', null, 0.75);
      }

      // Hit guardrail -> SMASH & LAUNCH OVER THE EDGE!
      if (Math.abs(v.lateral) >= f.halfWidth - 0.75 || v.phaseTimer > 0.92) {
        v.launched = true;
        v.fallY = 0.35;
        v.fallVy = 5.6;
        v.fallLatVel = v.crashSide * (9.5 + Math.random() * 2.5);
        v.crashYawVel = v.crashSide * 3.9;
        v.crashPitchVel = -3.1;
        v.crashRollVel = -v.crashSide * 5.2;
        if (v.mesh) v.mesh.scale.set(1.04, 0.92, 0.88);
        if (audioEngine) audioEngine.triggerCrash(1.15, true);
        if (crashEffects) {
          crashEffects.spawnSparks(worldPos, 30, null, 1.55);
          crashEffects.spawnSmoke(worldPos, 'fire', null, 1.15);
          crashEffects.spawnSmoke(worldPos, 'dark', null, 1.35);
        }
      }
    } else {
      // Stage 2: Parabolic free-fall off the elevated Shuto Expressway!
      v.fallVy -= 16.0 * dt;
      v.fallY += v.fallVy * dt;
      v.lateral += v.fallLatVel * dt;
      v.speed *= Math.exp(-dt * 0.55);
      v.s += Math.max(8, v.speed) * 0.68 * dt;
      if (v.s > this.spline.totalLength - 40) v.s = 30;

      v.crashYaw += v.crashYawVel * dt;
      v.crashPitch += v.crashPitchVel * dt;
      v.crashRoll += v.crashRollVel * dt;

      if (crashEffects && v.crashSmokeTimer > 0.065 && v.fallY > -34) {
        v.crashSmokeTimer = 0;
        crashEffects.spawnSmoke(worldPos, Math.random() > 0.7 ? 'fire' : 'dark', null, 1.05);
        if (v.fallY > -10) crashEffects.spawnSparks(worldPos, 4, null, 0.7);
      }
    }

    // Wildly flashing brake & hazard lights during loss of control
    const strobe = Math.floor(timeSec / 0.14) % 2 === 0;
    if (v.tlMat) {
      v.tlMat.color.setHex(strobe ? 0xff9900 : 0xff1010);
      v.tlMat.emissive.setHex(strobe ? 0xff8800 : 0xff0a05);
      v.tlMat.emissiveIntensity = strobe ? 18.0 : 5.0;
    }
    if (v.beamLight) {
      v.beamLight.color.setHex(0xff7700);
      v.beamLight.intensity = strobe && v.fallY > -15 ? 24.0 : 0.0;
      v.beamLight.visible = strobe && v.fallY > -15;
    }

    if (v.fallY < -48.0 || v.phaseTimer > 6.8) {
      this._resetAggressorAfterCrash(v, playerPhysics);
    }
  }

  /**
   * Tunnel Outcome: Aggressor snakes violently left-to-right inside Yamate Tunnel / Ohashi Spiral,
   * ricocheting off the concrete walls in sparks & metal crunches until spinning out as a smoking totaled wreck!
   */
  _updateCrashTunnelState(v, dt, playerPhysics, audioEngine, timeSec, crashEffects) {
    const f = this.spline.getFrameAt(v.s);
    const maxWall = f.halfWidth - 1.15;
    v.phaseTimer += dt;
    v.crashSmokeTimer += dt;

    const worldPos = f.position
      .clone()
      .addScaledVector(f.right, v.lateral)
      .addScaledVector(f.up, 0.78);

    if (v.phaseTimer < 2.25 && v.wreckHits < 4) {
      // Stage 1: Out-of-control wall-to-wall pinball snaking inside the tunnel!
      const latVel = (8.8 + v.wreckHits * 1.8) * v.crashSide;
      v.lateral += latVel * dt;
      v.crashYaw = Math.sin(v.phaseTimer * 11.5) * 0.68 + v.crashSide * 0.35;
      v.crashRoll = -v.crashSide * 0.16;
      v.speed = Math.max(8.0, v.speed * (1.0 - dt * 0.22));
      v.s += v.speed * dt;
      if (v.s > this.spline.totalLength - 40) v.s = 30;

      if (Math.abs(v.lateral) >= maxWall) {
        v.lateral = Math.sign(v.lateral) * maxWall;
        v.crashSide = -Math.sign(v.lateral);
        v.wreckHits++;
        v.speed *= 0.68;

        // Progressive structural crumple on every tunnel wall slam!
        const crush = Math.min(0.28, v.wreckHits * 0.075);
        if (v.mesh) v.mesh.scale.set(1.0 + crush * 0.32, 1.0 - crush * 0.48, 1.0 - crush * 0.85);
        if (audioEngine) audioEngine.triggerCrash(0.95 + v.wreckHits * 0.1, true);
        if (crashEffects) {
          crashEffects.spawnSparks(worldPos, 24, null, 1.35);
          crashEffects.spawnSmoke(worldPos, 'fire', null, 0.95);
          crashEffects.spawnSmoke(worldPos, 'dark', null, 1.25);
        }
      } else if (crashEffects && v.crashSmokeTimer > 0.09) {
        v.crashSmokeTimer = 0;
        crashEffects.spawnSmoke(worldPos, v.wreckHits > 0 ? 'dark' : 'steam', null, 0.85);
      }
    } else {
      // Stage 2: Totaled wreck (大破) spinning out & grinding to a smoking halt against tunnel edge!
      const stopSide = v.lateral >= 0 ? 1 : -1;
      const restLat = stopSide * (f.halfWidth - 1.25);
      v.lateral += (restLat - v.lateral) * Math.min(1, dt * 3.0);
      v.speed *= Math.exp(-dt * 2.8);
      if (v.speed < 0.3) v.speed = 0;
      v.s += v.speed * dt;
      if (v.s > this.spline.totalLength - 40) v.s = 30;

      const targetSpinYaw = stopSide * 1.95;
      v.crashYaw += (targetSpinYaw - v.crashYaw) * Math.min(1, dt * 4.5);
      v.crashRoll += (stopSide * 0.14 - v.crashRoll) * Math.min(1, dt * 5.0);
      v.crashPitch += (-0.08 - v.crashPitch) * Math.min(1, dt * 5.0);

      if (crashEffects && v.crashSmokeTimer > 0.11) {
        v.crashSmokeTimer = 0;
        crashEffects.spawnSmoke(worldPos, Math.random() > 0.68 ? 'fire' : 'dark', null, 1.25);
        if (v.speed > 2.0) crashEffects.spawnSparks(worldPos, 6, null, 0.8);
      }
    }

    // Flickering broken headlights & irregular hazard tail lamps
    const hazardErratic = Math.sin(timeSec * 19.0) > 0.15;
    if (v.hlMat) v.hlMat.emissiveIntensity = v.wreckHits >= 2 ? (Math.sin(timeSec * 41.0) > 0.55 ? 6.0 : 0.2) : 9.0;
    if (v.tlMat) {
      v.tlMat.color.setHex(hazardErratic ? 0xff8800 : 0x550808);
      v.tlMat.emissive.setHex(hazardErratic ? 0xff6600 : 0x440404);
      v.tlMat.emissiveIntensity = hazardErratic ? 12.0 : 1.2;
    }
    if (v.beamLight) {
      v.beamLight.color.setHex(0xff5510);
      v.beamLight.intensity = hazardErratic ? 22.0 : 6.0;
      v.beamLight.visible = true;
    }

    if (v.phaseTimer > 9.5 || playerPhysics.s - v.s > 135) {
      this._resetAggressorAfterCrash(v, playerPhysics);
    }
  }

  _updateRearAggressor(v, dt, playerPhysics, audioEngine, timeSec, playerActions, crashEffects) {
    if (v.phase === 'crash_fall') {
      this._updateCrashFallState(v, dt, playerPhysics, audioEngine, timeSec, crashEffects);
      return;
    }
    if (v.phase === 'crash_tunnel') {
      this._updateCrashTunnelState(v, dt, playerPhysics, audioEngine, timeSec, crashEffects);
      return;
    }

    const f = this.spline.getFrameAt(v.s);
    const maxLat = f.halfWidth - 1.25;
    const gap = playerPhysics.s - v.s; // >0 = behind player

    // When Patrol Car siren is blaring, even aggressors yield to the shoulder & back off!
    if (playerActions.siren && gap > -185 && gap < 60) {
      if (v.provoked && this._evaluateRetaliation(v, dt, playerPhysics, playerActions, timeSec, audioEngine)) return;
      const yieldSide = v.lateral > playerPhysics.lateral + 0.6 && playerPhysics.lateral < -0.8 ? 1 : -1;
      const shoulder = yieldSide * (f.halfWidth - 1.18);
      v.lateral += (shoulder - v.lateral) * Math.min(1, dt * 5.0);
      const yieldSpd = Math.min(14.5, Math.max(9.0, v.speed * 0.85));
      v.speed += (yieldSpd - v.speed) * Math.min(1, dt * 3.8);
      v.s += v.speed * dt;
      if (v.s > this.spline.totalLength - 40) v.s = 20;
      if (v.beamLight) v.beamLight.visible = false;
      return;
    }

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
      if (this._evaluateRetaliation(v, dt, playerPhysics, playerActions, timeSec, audioEngine)) return;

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

      if (this._evaluateRetaliation(v, dt, playerPhysics, playerActions, timeSec, audioEngine)) return;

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

  _updateFrontAggressor(v, dt, playerPhysics, audioEngine, timeSec, playerActions, crashEffects) {
    if (v.phase === 'crash_fall') {
      this._updateCrashFallState(v, dt, playerPhysics, audioEngine, timeSec, crashEffects);
      return;
    }
    if (v.phase === 'crash_tunnel') {
      this._updateCrashTunnelState(v, dt, playerPhysics, audioEngine, timeSec, crashEffects);
      return;
    }

    const f = this.spline.getFrameAt(v.s);
    const maxLat = f.halfWidth - 1.25;
    const aheadDist = v.s - playerPhysics.s;

    // When Patrol Car siren is blaring, front aggressors yield cleanly out of the pursuit corridor!
    if (playerActions.siren && aheadDist > -20 && aheadDist < 185) {
      if (v.provoked && this._evaluateRetaliation(v, dt, playerPhysics, playerActions, timeSec, audioEngine)) return;
      const yieldSide = v.lateral > playerPhysics.lateral + 0.6 && playerPhysics.lateral < -0.8 ? 1 : -1;
      const shoulder = yieldSide * (f.halfWidth - 1.18);
      v.lateral += (shoulder - v.lateral) * Math.min(1, dt * 5.2);
      const yieldSpd = Math.min(14.5, Math.max(9.0, v.speed * 0.85));
      v.speed += (yieldSpd - v.speed) * Math.min(1, dt * 3.8);
      v.s += v.speed * dt;
      if (v.s > this.spline.totalLength - 40) v.s = 120;
      if (v.beamLight) v.beamLight.visible = false;
      return;
    }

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

      if (this._evaluateRetaliation(v, dt, playerPhysics, playerActions, timeSec, audioEngine)) return;

      if (v.phaseTimer > 5.2 || aheadDist < -10) {
        v.phase = 'flee';
        v.phaseTimer = 0;
      }
    } else if (v.phase === 'flee') {
      // Runs ahead at catchable speed (~130-165 km/h) so player can chase & retaliate!
      const fleeSpd = Math.min(46, Math.max(30, playerSpeed + (aheadDist < 32 ? 8 : -2)));
      v.speed += (fleeSpd - v.speed) * Math.min(1, dt * 2.5);
      if (this._evaluateRetaliation(v, dt, playerPhysics, playerActions, timeSec, audioEngine)) return;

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

  update(
    dt,
    playerPhysics,
    audioEngine,
    timeSec = 0,
    playerActions = { flashing: false, honking: false },
    crashEffects = null
  ) {
    const rotMat = new THREE.Matrix4();
    const crashQuat = new THREE.Quaternion();
    const crashEuler = new THREE.Euler(0, 0, 0, 'YXZ');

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
      let targetLat = isTwoLane ? (v.laneIdx <= 0 ? -2.1 : 2.1) : v.laneIdx * 3.45;
      let latRate = 2.5;
      let targetSpd = v.desiredSpeed;

      // === EMERGENCY VEHICLE YIELDING: All traffic smoothly pulls aside when Patrol Siren is ON! ===
      const aheadOfPlayer = v.s - playerPhysics.s;
      const sirenYielding = playerActions.siren && aheadOfPlayer > -18 && aheadOfPlayer < 195;
      if (sirenYielding) {
        // Pull cleanly to the far-left shoulder (or far-right if player is hugging left & car is already on right!)
        const shoulderOffset = f.halfWidth - 1.15;
        const yieldRight = v.lateral > 1.2 && playerPhysics.lateral < -1.0;
        targetLat = yieldRight ? shoulderOffset : -shoulderOffset;
        latRate = 5.4;
        targetSpd = Math.min(targetSpd, 13.5);
      }

      v.lateral += (targetLat - v.lateral) * Math.min(1, dt * latRate);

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
        this._updateRearAggressor(v, dt, playerPhysics, audioEngine, timeSec, playerActions, crashEffects);
      } else if (v.role === 'aggressor_front') {
        this._updateFrontAggressor(v, dt, playerPhysics, audioEngine, timeSec, playerActions, crashEffects);
      }

      const nf = this.spline.getFrameAt(v.s);
      v.mesh.position.copy(nf.position).addScaledVector(nf.right, v.lateral);
      if (v.fallY) {
        v.mesh.position.addScaledVector(nf.up, v.fallY);
      }
      rotMat.makeBasis(nf.right, nf.up, nf.tangent.clone().negate());
      v.mesh.quaternion.setFromRotationMatrix(rotMat);

      if (v.phase === 'crash_fall' || v.phase === 'crash_tunnel') {
        crashEuler.set(v.crashPitch || 0, v.crashYaw || 0, v.crashRoll || 0, 'YXZ');
        crashQuat.setFromEuler(crashEuler);
        v.mesh.quaternion.multiply(crashQuat);
      }

      v.wheelSpin += (v.speed / 0.36) * dt;
      for (let w = 0; w < v.wheels.length; w++) {
        v.wheels[w].rotation.x = -v.wheelSpin;
      }

      v.whooshCooldown = Math.max(0, v.whooshCooldown - dt);
      const dsPlayer = Math.abs(v.s - playerPhysics.s);
      const dlPlayer = Math.abs(v.lateral - playerPhysics.lateral);
      const relSpeed = Math.abs(playerPhysics.vLong - v.speed);
      if (dsPlayer < 4.5 && dlPlayer < 4.8 && relSpeed > 6.5 && v.whooshCooldown <= 0 && (v.fallY || 0) > -2.0) {
        v.whooshCooldown = 2.4;
        if (audioEngine) audioEngine.triggerPassingWhoosh(relSpeed, nf.tunnelFactor);
      }
    }

    if (this.retaliatedToastTimer > 0) {
      this.activeAlert = this.lastRetaliationOutcome === 'tunnel' ? 'retaliated_tunnel' : 'retaliated_fall';
    }
  }
}
