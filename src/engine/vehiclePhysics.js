import * as THREE from 'three';

/**
 * High-Fidelity 4-Wheel Dynamic Vehicle Physics for 40-Series Toyota Alphard (2.4L Turbo / Direct Shift-8AT)
 * Fixed 120 Hz sub-stepped solver featuring:
 *  - Authentic Alphard curb mass (2,230 kg), CG height (0.68m), wheelbase (3.00m), track (1.60m)
 *  - Pacejka Magic Formula tire model with combined-slip friction circle & load sensitivity
 *  - Real-time 4-corner normal load transfer (pitch dive/squat + body roll + road grade/banking)
 *  - 2nd-order damped spring-damper chassis heave, roll, pitch, & independent wheel bump travel
 *  - Realistic 8-speed automatic transmission (ECO / NORMAL / SPORT + Manual M1-M8 paddle shift)
 *  - Turbo boost spool dynamics, ABS braking modulation, VSC/TRC stability control
 *  - Road expansion-joint impulse excitation & elastic guardrail contact physics
 */

const GRAVITY = 9.81;

// Tuned 40-Series Toyota Alphard Wangan Spec (320 km/h Twin-Turbo + E-Four High-Output)
const SPEC = {
  mass: 2230,          // kg
  Iz: 4280,            // kg*m^2 yaw inertia
  wheelbase: 3.00,     // m
  frontAxle: 1.38,     // m from CG
  rearAxle: 1.62,      // m from CG
  track: 1.60,         // m
  cgHeight: 0.68,      // m
  wheelRadius: 0.365,  // m (225/55R19)
  Cd: 0.28,            // Wangan aero-tuned drag for 320 km/h capability
  frontalArea: 2.85,   // m^2
  airDensity: 1.225,   // kg/m^3
  rollingResist: 0.011,
  maxSteerRad: 0.56,
  // 8-Speed Direct Shift ratios cleanly geared for 325+ km/h in 8th @ 6,300 RPM!
  gearRatios: [3.85, 2.55, 1.82, 1.38, 1.10, 0.89, 0.72, 0.57],
  reverseRatio: -3.80,
  finalDrive: 2.75,
  drivetrainEff: 0.92,
  idleRpm: 760,
  redlineRpm: 6600,
  maxBrakeTorque: 26000, // Upgraded carbon-ceramic braking for 320 km/h stopping power!
  rollStiffness: 38.0,
  rollDamping: 8.2,
  pitchStiffness: 40.0,
  pitchDamping: 8.4,
  heaveStiffness: 46.0,
  heaveDamping: 9.0,
};

function pacejka(slip, Fz, mu = 1.18) {
  if (Fz <= 10) return 0;
  const loadFactor = 1.0 - 0.05 * Math.min(1.5, Fz / 7500);
  const D = mu * loadFactor * Fz;
  const B = 10.4;
  const C = 1.60;
  const E = 0.52;
  const Bx = B * slip;
  return D * Math.sin(C * Math.atan(Bx - E * (Bx - Math.atan(Bx))));
}

/**
 * High-output Wangan Twin-Turbo + E-Four torque curve (airplane-takeoff acceleration!).
 * Normal full throttle: explosive ~880 Nm; Double-Tap Overboost: ~1,580 Nm jet takeoff thrust!
 */
function engineTorqueCurve(rpm, boost, overboost = false) {
  const r = THREE.MathUtils.clamp(rpm, 600, 6800);
  let base;
  if (r < 1700) {
    base = 520 + ((r - 600) / 1100) * 340;
  } else if (r < 5400) {
    base = 860 + ((r - 1700) / 3700) * 160;
  } else {
    base = 1020 - ((r - 5400) / 1400) * 160;
  }
  const naTorque = base * 0.68;
  const boostTorque = base * 0.32 * boost;
  return (naTorque + boostTorque) * (overboost ? 1.85 : 1.0);
}

export class AlphardPhysics {
  constructor(spline) {
    this.spline = spline;

    // World position & orientation (yaw = 0 points along -Z)
    this.position = new THREE.Vector3();
    this.yaw = 0;
    this.pitch = 0;
    this.roll = 0;

    // Body-frame velocities (m/s)
    this.vLong = 0; // forward (+ = forward)
    this.vLat = 0;  // right (+ = right)
    this.yawRate = 0; // rad/s (+ = turning left / CCW)

    // Spline tracking state
    this.s = 60;
    this.lateral = 1.8; // Start in left/center-left Japanese driving lane!
    this.roadFrame = spline.getFrameAt(this.s);

    // Powertrain state
    this.gear = 1; // 1..8, 0=N, -1=R
    this.manualMode = false;
    this.driveMode = 'NORMAL'; // 'ECO' | 'NORMAL' | 'SPORT'
    this.rpm = SPEC.idleRpm;
    this.boost = 0.0; // 0..1 turbo spool
    this.overboostTimer = 0.0; // Double-tap ACCEL Jet Takeoff Overboost!
    this.overboostActive = false;
    this.shiftTimer = 0;
    this.shiftCooldown = 0;
    this.shiftBlip = 0;

    // Control inputs (smoothed)
    this.throttle = 0;
    this.brake = 0;
    this.handbrake = 0;
    this.steerInput = 0;
    this.steerAngle = 0; // road wheel steer angle (rad)
    this.steeringWheelAngle = 0; // cockpit wheel angle (rad)

    // Electronic aids
    this.vscEnabled = true;
    this.absActive = false;
    this.vscActive = false;

    // 4-corner suspension & dynamic chassis pose
    this.bodyRoll = 0;
    this.bodyRollVel = 0;
    this.bodyPitch = 0;
    this.bodyPitchVel = 0;
    this.bodyHeave = 0;
    this.bodyHeaveVel = 0;

    this.wheelSpin = 0;
    this.wheelLoads = { fl: 5900, fr: 5900, rl: 5050, rr: 5050 };
    this.wheelJounce = { fl: 0, fr: 0, rl: 0, rr: 0 };

    // Telemetry & audio event outputs
    this.accelLong = 0; // m/s^2
    this.accelLat = 0;  // m/s^2
    this.slipIntensity = 0; // 0..1 for tire screech
    this.wallScrape = 0;    // 0..1 for guardrail scrape audio
    this.wallImpactEvent = 0;
    this.jointBumpFront = false;
    this.jointBumpRear = false;
    this.lastJointIndexFront = 0;
    this.lastJointIndexRear = 0;
    this.speedKmh = 0;

    // Lights & driver signals
    this.headlightsOn = true;
    this.highBeam = false;
    this.blinker = 0; // -1 = left, 0 = off, +1 = right, 2 = hazard
    this.brakeLightOn = false;
    this.reverseLightOn = false;

    this.resetAt(60, 0.0);
  }

  resetAt(startS, lateralOffset = 0.0) {
    this.s = THREE.MathUtils.clamp(startS, 10, this.spline.totalLength - 40);
    this.lateral = lateralOffset;
    const frame = this.spline.getFrameAt(this.s);
    this.roadFrame = frame;

    this.position.copy(frame.position).addScaledVector(frame.right, this.lateral);
    this.yaw = Math.atan2(-frame.tangent.x, -frame.tangent.z);
    this.vLong = 16.5; // Start cruising smoothly at ~60 km/h on Bayshore!
    this.vLat = 0;
    this.yawRate = 0;
    this.gear = 4;
    this.rpm = 1850;
    this.boost = 0.15;
    this.bodyRoll = 0;
    this.bodyRollVel = 0;
    this.bodyPitch = 0;
    this.bodyPitchVel = 0;
    this.bodyHeave = 0;
    this.bodyHeaveVel = 0;
    this.steerAngle = 0;
    this.lastJointIndexFront = Math.floor(this.s / 32);
    this.lastJointIndexRear = Math.floor((this.s - 3.0) / 32);
  }

  shiftUp() {
    this.manualMode = true;
    if (this.gear < 8) {
      this.gear = this.gear === -1 ? 1 : this.gear + 1;
      this.shiftTimer = 0.14;
    }
  }

  shiftDown() {
    this.manualMode = true;
    if (this.gear > 1) {
      this.gear -= 1;
      this.shiftTimer = 0.12;
      this.shiftBlip = 0.65;
    } else if (this.gear === 1 && this.vLong < 1.5) {
      this.gear = -1;
      this.shiftTimer = 0.18;
    }
  }

  cycleDriveMode() {
    const order = ['ECO', 'NORMAL', 'SPORT'];
    this.driveMode = order[(order.indexOf(this.driveMode) + 1) % order.length];
    return this.driveMode;
  }

  triggerOverboost() {
    this.overboostTimer = 4.5;
    this.overboostActive = true;
    this.boost = 1.0;
    this.shiftBlip = 0.9;
  }

  /**
   * Step physics with fixed 120 Hz sub-stepping for rock-solid tire & suspension stability.
   */
  update(dt, controls, trafficVehicles = []) {
    const clampedDt = Math.min(dt, 0.05);
    const subSteps = 4;
    const h = clampedDt / subSteps;

    // Reset per-frame one-shot events
    this.jointBumpFront = false;
    this.jointBumpRear = false;
    this.wallImpactEvent = 0;

    if (this.overboostTimer > 0) {
      this.overboostTimer = Math.max(0, this.overboostTimer - clampedDt);
      if (controls.brake > 0.25) this.overboostTimer = 0;
    }
    this.overboostActive = this.overboostTimer > 0 && (controls.throttle > 0.1 || this.overboostTimer > 3.6);

    for (let i = 0; i < subSteps; i++) {
      this._subStep(h, controls, trafficVehicles);
    }

    this.speedKmh = Math.abs(this.vLong) * 3.6;
    this.brakeLightOn = this.brake > 0.05 || this.handbrake > 0.1;
    this.reverseLightOn = this.gear === -1;
  }

  _subStep(dt, controls, trafficVehicles) {
    // 1. Smooth driver inputs (if Overboost active, auto-pin throttle for explosive takeoff!)
    const throttleTarget = this.overboostActive ? 1.0 : controls.throttle;
    const brakeTarget = controls.brake;
    const steerTarget = controls.steer; // +1 = left, -1 = right

    this.throttle += (throttleTarget - this.throttle) * Math.min(1, dt * 16);
    this.brake += (brakeTarget - this.brake) * Math.min(1, dt * 18);
    this.handbrake = controls.handbrake ? 1 : 0;

    // Speed-sensitive electric power steering (ultra-stable all the way to 320 km/h!)
    const speedAbs = Math.abs(this.vLong);
    const speedSteerScale = 1.0 / (1.0 + Math.pow(speedAbs / 24.0, 1.55));
    const maxSteerNow = SPEC.maxSteerRad * Math.max(0.08, speedSteerScale);

    const steerRate = Math.abs(steerTarget) > 0.02 ? 7.5 : 10.5;
    this.steerInput += (steerTarget - this.steerInput) * Math.min(1, dt * steerRate);
    this.steerAngle = this.steerInput * maxSteerNow;
    this.steeringWheelAngle = this.steerInput * 4.8 * Math.max(0.28, speedSteerScale + 0.16);

    // 2. Project current world position onto road spline to get slope, banking, & walls
    const proj = this.spline.projectPoint(this.position, this.s);
    this.s = proj.s;
    this.lateral = proj.lateral;
    this.roadFrame = proj.frame;

    const fwdX = -Math.sin(this.yaw);
    const fwdZ = -Math.cos(this.yaw);
    const rightX = Math.cos(this.yaw);
    const rightZ = -Math.sin(this.yaw);

    // 3. Automatic Transmission & Engine RPM / Turbo Boost Model
    this.shiftTimer = Math.max(0, this.shiftTimer - dt);
    this.shiftCooldown = Math.max(0, this.shiftCooldown - dt);
    this.shiftBlip = Math.max(0, this.shiftBlip - dt * 4.0);

    if (!this.manualMode) {
      if (this.gear === -1 && this.throttle > 0.1 && this.vLong > -0.5) {
        this.gear = 1;
      } else if (this.gear >= 1 && this.brake > 0.5 && this.throttle < 0.05 && this.vLong < 0.3 && controls.reverseHold) {
        this.gear = -1;
      }
    }

    const activeRatio =
      this.gear === -1
        ? SPEC.reverseRatio
        : this.gear >= 1
        ? SPEC.gearRatios[this.gear - 1]
        : 0;

    const wheelOmega = this.vLong / SPEC.wheelRadius;
    const coupledRpm = Math.abs(wheelOmega * activeRatio * SPEC.finalDrive * (60 / (2 * Math.PI)));

    const converterMinRpm = SPEC.idleRpm + this.throttle * 1450 + this.shiftBlip * 1400 + (this.overboostActive ? 1200 : 0);
    const targetRpm = THREE.MathUtils.clamp(
      Math.max(coupledRpm, converterMinRpm),
      SPEC.idleRpm,
      SPEC.redlineRpm + 200
    );
    this.rpm += (targetRpm - this.rpm) * Math.min(1, dt * 18);

    // Automatic 8AT shift schedule (fast crisp shifts up to 320 km/h!)
    if (!this.manualMode && this.gear >= 1 && this.shiftCooldown <= 0) {
      const modeMult = this.overboostActive ? 1.32 : this.driveMode === 'SPORT' ? 1.24 : this.driveMode === 'ECO' ? 0.86 : 1.05;
      const upshiftRpm = (2600 + this.throttle * 3400) * modeMult;
      const downshiftRpm = (1350 + this.throttle * 1350) * modeMult;

      if (this.gear < 8 && this.rpm > Math.min(6350, upshiftRpm) && this.vLong > 5) {
        this.gear++;
        this.shiftTimer = 0.07;
        this.shiftCooldown = 0.25;
      } else if (this.gear > 1 && this.rpm < downshiftRpm) {
        this.gear--;
        this.shiftTimer = 0.07;
        this.shiftCooldown = 0.24;
        this.shiftBlip = 0.55;
      }
    }

    // Twin-Turbo + Overboost spool
    const boostTarget = this.overboostActive
      ? 1.0
      : this.throttle > 0.12 && this.rpm > 1200
      ? Math.min(1.0, this.throttle * ((this.rpm - 1000) / 1500))
      : 0.0;
    const boostRate = boostTarget > this.boost ? 5.5 : 5.0;
    this.boost += (boostTarget - this.boost) * Math.min(1, dt * boostRate);

    // 4. Longitudinal Drive & Airplane-Takeoff Thrust Forces
    const throttleScale = this.driveMode === 'ECO' ? 0.78 : this.driveMode === 'SPORT' ? 1.25 : 1.05;
    const effectiveThrottle = this.shiftTimer > 0 ? this.throttle * 0.65 : this.throttle * throttleScale;
    const engTorque = engineTorqueCurve(this.rpm, this.boost, this.overboostActive) * effectiveThrottle;

    const engineBrake = (1.0 - Math.min(1, effectiveThrottle)) * (0.045 * Math.max(0, this.rpm - SPEC.idleRpm));
    let driveForce = 0;
    if (this.gear !== 0) {
      const netEngineTorque = engTorque - (this.vLong * Math.sign(activeRatio) > 0.5 ? engineBrake : 0);
      driveForce = (netEngineTorque * activeRatio * SPEC.finalDrive * SPEC.drivetrainEff) / SPEC.wheelRadius;
      // Add direct airplane-takeoff e-motor + jet overboost thrust when accelerating hard!
      if (this.gear >= 1 && this.throttle > 0.4) {
        const jetBonus = this.overboostActive ? 19500 : (this.driveMode === 'SPORT' ? 9200 : 5400);
        driveForce += jetBonus * this.throttle;
      }
    }

    // 320 km/h (88.9 m/s) top speed capability!
    const vmax = this.driveMode === 'ECO' ? 69.5 : 88.95; // 320.2 km/h!
    if (this.vLong > vmax && driveForce > 0) {
      driveForce *= Math.max(0, 1.0 - (this.vLong - vmax) / 2.2);
    }

    const brakePedalForce = (this.brake * SPEC.maxBrakeTorque) / SPEC.wheelRadius;
    const handbrakeForce = (this.handbrake * 12000) / SPEC.wheelRadius;
    this.absActive = false;

    // 5. Dynamic 4-Wheel Normal Load Transfer + High-Speed Aero Downforce (planted at 320 km/h!)
    const downforce = 1.15 * speedAbs * speedAbs; // ~9,000 N aero downforce at 320 km/h!
    const staticFront = ((SPEC.mass * GRAVITY + downforce) * SPEC.rearAxle) / SPEC.wheelbase;
    const staticRear = ((SPEC.mass * GRAVITY + downforce) * SPEC.frontAxle) / SPEC.wheelbase;
    const longTransfer = (SPEC.mass * this.accelLong * SPEC.cgHeight) / SPEC.wheelbase;
    const latTransfer = (SPEC.mass * this.accelLat * SPEC.cgHeight) / SPEC.track;

    const fzF = Math.max(800, staticFront - longTransfer);
    const fzR = Math.max(800, staticRear + longTransfer);

    this.wheelLoads.fl = Math.max(400, fzF * 0.5 + latTransfer * 0.56);
    this.wheelLoads.fr = Math.max(400, fzF * 0.5 - latTransfer * 0.56);
    this.wheelLoads.rl = Math.max(400, fzR * 0.5 + latTransfer * 0.44);
    this.wheelLoads.rr = Math.max(400, fzR * 0.5 - latTransfer * 0.44);

    // 6. Pacejka Lateral Tire Forces (High-grip performance tires for 320 km/h stability)
    const vxSafe = Math.max(2.2, Math.abs(this.vLong));
    const signV = this.vLong >= 0 ? 1 : -1;

    const alphaF = Math.atan2(this.vLat - this.yawRate * SPEC.frontAxle, vxSafe) * signV + this.steerAngle;
    const alphaR = Math.atan2(this.vLat + this.yawRate * SPEC.rearAxle, vxSafe) * signV;

    let FyF = -pacejka(alphaF, this.wheelLoads.fl + this.wheelLoads.fr, 1.20);
    let FyR = -pacejka(alphaR, this.wheelLoads.rl + this.wheelLoads.rr, 1.24);

    if (this.handbrake > 0.1) {
      FyR *= 0.28;
    }

    const maxLongGrip = (fzF + fzR) * (this.overboostActive ? 1.85 : 1.45);
    let FxBrake = 0;
    if (Math.abs(this.vLong) > 0.08) {
      const requestedBrake = brakePedalForce + handbrakeForce;
      if (requestedBrake > maxLongGrip * 0.92 && this.brake > 0.25 && speedAbs > 4.0) {
        this.absActive = true;
        const pulse = 0.88 + 0.10 * Math.sin(performance.now() * 0.095);
        FxBrake = -Math.sign(this.vLong) * maxLongGrip * pulse;
      } else {
        FxBrake = -Math.sign(this.vLong) * requestedBrake;
      }
    } else if (this.brake > 0.05 || this.handbrake > 0.1) {
      this.vLong = 0;
      this.vLat *= 0.8;
    }

    const maxDriveGrip = maxLongGrip * 0.98;
    let clampedDrive = THREE.MathUtils.clamp(driveForce, -maxDriveGrip, maxDriveGrip);

    const longUse = Math.min(0.82, Math.abs(clampedDrive + FxBrake) / Math.max(1000, maxLongGrip));
    const latAvail = Math.sqrt(Math.max(0.28, 1.0 - longUse * longUse * 0.62));
    FyF *= latAvail;
    FyR *= latAvail;

    // 7. VSC / TRC Electronic Stability Control (Toyota Safety Sense / VSC)
    this.vscActive = false;
    let vscYawTorque = 0;
    if (this.vscEnabled && speedAbs > 6.0) {
      const desiredYawRate = (this.vLong * Math.tan(this.steerAngle)) / SPEC.wheelbase;
      const yawErr = this.yawRate - desiredYawRate;
      if (Math.abs(yawErr) > 0.16) {
        this.vscActive = true;
        vscYawTorque = -yawErr * 6200;
        clampedDrive *= 0.65;
      }
    }

    // 8. Aerodynamic Drag, Rolling Resistance & Road Slope/Banking Gravity!
    const aeroDrag = -0.5 * SPEC.airDensity * SPEC.Cd * SPEC.frontalArea * this.vLong * Math.abs(this.vLong);
    const rollRes = Math.abs(this.vLong) > 0.05 ? -Math.sign(this.vLong) * SPEC.rollingResist * SPEC.mass * GRAVITY : 0;

    // Project road gravity onto vehicle's local forward & right axes!
    // Road tangent.y = sin(grade); road right.y = sin(bank)
    const alignFwd = fwdX * this.roadFrame.tangent.x + fwdZ * this.roadFrame.tangent.z;
    const alignRight = rightX * this.roadFrame.right.x + rightZ * this.roadFrame.right.z;
    const gravLong = -SPEC.mass * GRAVITY * this.roadFrame.tangent.y * alignFwd;
    const gravLat = -SPEC.mass * GRAVITY * this.roadFrame.right.y * alignRight;

    // 9. Integrate Body-Frame Equations of Motion
    const FxTotal = clampedDrive + FxBrake + aeroDrag + rollRes + gravLong;
    const FyTotal = FyF + FyR + gravLat;
    // Note: yawRate > 0 is LEFT turn (CCW), while Fy > 0 is RIGHT.
    // So a negative FyF (pulling front LEFT) produces POSITIVE yaw torque!
    const MzTotal = -FyF * SPEC.frontAxle + FyR * SPEC.rearAxle + vscYawTorque;

    const aLong = FxTotal / SPEC.mass;
    const aLat = FyTotal / SPEC.mass;

    // Smooth telemetry accelerations
    this.accelLong += (aLong - this.accelLong) * Math.min(1, dt * 15);
    this.accelLat += (aLat - this.accelLat) * Math.min(1, dt * 15);

    // Low-speed kinematic stability blend (eliminates bicycle singularity below 2 m/s)
    if (speedAbs < 1.8) {
      this.vLong += aLong * dt;
      this.vLat *= Math.exp(-dt * 12);
      const kinYaw = (this.vLong * Math.tan(this.steerAngle)) / SPEC.wheelbase;
      this.yawRate += (kinYaw - this.yawRate) * Math.min(1, dt * 15);
    } else {
      // Standard Newton-Euler rotating body frame equations
      // v_dot_long = aLong - yawRate * vLat (since +yaw is left, rotating fwd toward -right!)
      this.vLong += (aLong - this.yawRate * this.vLat) * dt;
      this.vLat += (aLat + this.yawRate * this.vLong) * dt;
      this.yawRate += (MzTotal / SPEC.Iz) * dt;
      // Subtle tire scrub damping
      this.yawRate *= Math.exp(-dt * 0.45);
    }

    // Stop creep when very slow & braking
    if (Math.abs(this.vLong) < 0.04 && this.throttle < 0.02 && this.brake > 0.02) {
      this.vLong = 0;
    }

    // Update World Position & Yaw
    this.yaw += this.yawRate * dt;
    const worldVx = fwdX * this.vLong + rightX * this.vLat;
    const worldVz = fwdZ * this.vLong + rightZ * this.vLat;

    this.position.x += worldVx * dt;
    this.position.z += worldVz * dt;

    // Re-project onto road deck to snap vertical position cleanly & enforce guardrail walls
    const nextProj = this.spline.projectPoint(this.position, this.s);
    this.s = nextProj.s;
    this.lateral = nextProj.lateral;
    this.roadFrame = nextProj.frame;

    const carHalfW = 0.96;
    const maxLat = this.roadFrame.halfWidth - carHalfW;
    this.wallScrape = Math.max(0, this.wallScrape - dt * 5.0);

    if (Math.abs(this.lateral) > maxLat) {
      const side = Math.sign(this.lateral);
      const penetration = Math.abs(this.lateral) - maxLat;
      this.lateral = side * maxLat;

      // Push car back inside barrier & apply realistic glancing rebound + wall friction!
      const roadHeading = Math.atan2(-this.roadFrame.tangent.x, -this.roadFrame.tangent.z);
      let headingDiff = this.yaw - roadHeading;
      while (headingDiff > Math.PI) headingDiff -= Math.PI * 2;
      while (headingDiff < -Math.PI) headingDiff += Math.PI * 2;

      const impactSpeed = Math.abs(this.vLong * Math.sin(headingDiff) + this.vLat * Math.cos(headingDiff));
      if (impactSpeed > 1.8) {
        this.wallImpactEvent = Math.max(this.wallImpactEvent, Math.min(1, impactSpeed / 14));
      }
      this.wallScrape = Math.min(1, Math.max(this.wallScrape, speedAbs / 25));

      // Gently align yaw toward guardrail tangent & damp speed slightly
      this.yaw -= headingDiff * Math.min(0.65, dt * 12 + penetration * 0.4);
      this.yawRate *= 0.4;
      this.vLat = -side * Math.min(2.0, impactSpeed * 0.25);
      this.vLong *= Math.max(0.82, 1.0 - dt * 0.9);
    }

    // Simple elastic/glancing collision with AI traffic vehicles
    for (let i = 0; i < trafficVehicles.length; i++) {
      const tv = trafficVehicles[i];
      const ds = Math.abs(tv.s - this.s);
      if (ds < 5.6) {
        const dl = this.lateral - tv.lateral;
        const minLen = (tv.length || 4.8) * 0.5 + 2.45;
        const minWid = (tv.width || 1.85) * 0.5 + 0.95;
        if (ds < minLen && Math.abs(dl) < minWid) {
          const overlapS = minLen - ds;
          const overlapL = minWid - Math.abs(dl);
          this.wallImpactEvent = Math.max(this.wallImpactEvent, Math.min(1, Math.abs(this.vLong - tv.speed) / 15 + 0.2));
          if (overlapS < overlapL) {
            // Rear-end or front bump
            const pushDir = this.s < tv.s ? -1 : 1;
            this.s += pushDir * overlapS * 0.65;
            this.vLong = tv.speed * 0.85 + pushDir * 2.0;
          } else {
            // Side rub
            const pushL = dl >= 0 ? 1 : -1;
            this.lateral = THREE.MathUtils.clamp(this.lateral + pushL * overlapL * 0.7, -maxLat, maxLat);
            this.vLat += pushL * 1.8;
            this.wallScrape = Math.max(this.wallScrape, 0.7);
          }
        }
      }
    }

    // Exact 3D surface placement on banked/sloped expressway deck
    this.position
      .copy(this.roadFrame.position)
      .addScaledVector(this.roadFrame.right, this.lateral);

    // 10. Expansion Joint Road Excitation (Signature Shuto Viaduct "Ba-Dump" every 32m!)
    const jointSpacing = 32.0;
    const isViaduct = this.roadFrame.tunnelFactor < 0.35; // viaduct joints outside deep tunnel
    const curJFront = Math.floor((this.s + 1.5) / jointSpacing);
    const curJRear = Math.floor((this.s - 1.5) / jointSpacing);

    if (isViaduct && speedAbs > 4.0) {
      if (curJFront !== this.lastJointIndexFront) {
        this.jointBumpFront = true;
        const bump = Math.min(1.0, speedAbs / 30.0);
        this.bodyHeaveVel += 0.24 * bump;
        this.bodyPitchVel += 0.22 * bump; // nose lifts briefly
        this.wheelJounce.fl = 0.045 * bump;
        this.wheelJounce.fr = 0.045 * bump;
      }
      if (curJRear !== this.lastJointIndexRear) {
        this.jointBumpRear = true;
        const bump = Math.min(1.0, speedAbs / 30.0);
        this.bodyHeaveVel += 0.20 * bump;
        this.bodyPitchVel -= 0.20 * bump; // rear lifts -> nose nods
        this.wheelJounce.rl = 0.045 * bump;
        this.wheelJounce.rr = 0.045 * bump;
      }
    }
    this.lastJointIndexFront = curJFront;
    this.lastJointIndexRear = curJRear;

    // 11. 2nd-Order Spring-Damper Chassis Body Roll, Pitch, & Heave!
    // Cornering left -> lateral force is negative right -> inertia throws tall Alphard body RIGHT (+roll!)
    const targetRoll = THREE.MathUtils.clamp(-this.accelLat * 0.0085, -0.095, 0.095);
    // Braking (accelLong < 0) -> nose dives (-pitch); Accelerating -> rear squats (+pitch)
    const targetPitch = THREE.MathUtils.clamp(this.accelLong * 0.0062, -0.055, 0.048);

    const rollAcc = (targetRoll - this.bodyRoll) * SPEC.rollStiffness - this.bodyRollVel * SPEC.rollDamping;
    this.bodyRollVel += rollAcc * dt;
    this.bodyRoll += this.bodyRollVel * dt;

    const pitchAcc = (targetPitch - this.bodyPitch) * SPEC.pitchStiffness - this.bodyPitchVel * SPEC.pitchDamping;
    this.bodyPitchVel += pitchAcc * dt;
    this.bodyPitch += this.bodyPitchVel * dt;

    const heaveAcc = -this.bodyHeave * SPEC.heaveStiffness - this.bodyHeaveVel * SPEC.heaveDamping;
    this.bodyHeaveVel += heaveAcc * dt;
    this.bodyHeave += this.bodyHeaveVel * dt;

    // Decay individual wheel bump jounce
    for (const k of ['fl', 'fr', 'rl', 'rr']) {
      this.wheelJounce[k] *= Math.exp(-dt * 18);
    }

    // Wheel spin angle (rad)
    this.wheelSpin += (this.vLong / SPEC.wheelRadius) * dt;

    // Tire squeal slip intensity (0..1)
    const peakAlpha = Math.max(Math.abs(alphaF), Math.abs(alphaR));
    const slipRaw = speedAbs > 6.5 ? Math.max(0, (peakAlpha - 0.115) / 0.18) : 0;
    const brakeScreech = this.absActive ? 0.45 : this.handbrake > 0.5 && speedAbs > 5 ? 0.85 : 0;
    this.slipIntensity += (Math.min(1, Math.max(slipRaw, brakeScreech)) - this.slipIntensity) * Math.min(1, dt * 12);
  }
}
