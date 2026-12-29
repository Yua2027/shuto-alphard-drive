import * as THREE from 'three';

/**
 * Realistic Japanese Shuto Expressway AI Traffic Manager
 * Uses Blender-modeled GLB vehicles (Crown Sedan, Tokyo Taxi, HiAce Van, 4-Ton Box Truck)
 * following keep-left Japanese highway etiquette, smooth car-following distances,
 * Ohashi JCT spiral speed reduction, spinning wheels, and close-pass Doppler audio triggers!
 */

export class TrafficManager {
  constructor(scene, spline, templates) {
    this.scene = scene;
    this.spline = spline;
    this.templates = templates; // { sedan, taxi, van, truck }
    this.vehicles = [];
    this.group = new THREE.Group();
    this.scene.add(this.group);

    this._spawnFleet(28);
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
      // Vary sedan paint colors subtly so traffic looks organic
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
        if (child.name && child.name.startsWith('Wheel')) {
          wheels.push(child);
        }
      });

      const s = 180 + (i * (this.spline.totalLength - 420)) / count;
      const laneIdx = spec.lanePref === -1 ? -1 : i % 3 === 0 ? 1 : 0; // -1 = left (slow), 0 = center, 1 = right (fast)

      this.group.add(mesh);
      this.vehicles.push({
        mesh,
        wheels,
        type: spec.key,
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

  update(dt, playerPhysics, audioEngine) {
    const rotMat = new THREE.Matrix4();

    // Sort vehicles by arc-length s for smooth car-following speed adaptation
    this.vehicles.sort((a, b) => a.s - b.s);

    for (let i = 0; i < this.vehicles.length; i++) {
      const v = this.vehicles[i];
      const f = this.spline.getFrameAt(v.s);

      // Compute lane lateral target respecting current road width (3-lane Bayshore vs 2-lane Tunnel/Ohashi)
      const isTwoLane = f.halfWidth < 5.35;
      let targetLat;
      if (isTwoLane) {
        targetLat = v.laneIdx <= 0 ? -2.1 : 2.1;
      } else {
        targetLat = v.laneIdx * 3.45;
      }
      v.lateral += (targetLat - v.lateral) * Math.min(1, dt * 2.5);

      // Slow down naturally in Ohashi JCT tight 40 km/h spiral!
      let targetSpd = v.desiredSpeed;
      if (v.s > 5950 && v.s < 7460) {
        targetSpd = Math.min(targetSpd, 13.5); // ~48 km/h in Ohashi spiral
      } else if (v.s > 2550 && v.s < 3120) {
        targetSpd = Math.min(targetSpd, 19.5); // ~70 km/h entering Oi JCT
      }

      // Check car ahead in same lane
      for (let j = i + 1; j < this.vehicles.length; j++) {
        const ahead = this.vehicles[j];
        const gap = ahead.s - v.s;
        if (gap > 55) break;
        if (Math.abs(ahead.lateral - v.lateral) < 2.2) {
          if (gap < 28) {
            targetSpd = Math.min(targetSpd, ahead.speed * Math.max(0.3, (gap - 8) / 20));
          }
          break;
        }
      }

      // Also avoid rear-ending the player's Alphard if player is slow ahead
      const gapPlayer = playerPhysics.s - v.s;
      if (gapPlayer > 4 && gapPlayer < 32 && Math.abs(playerPhysics.lateral - v.lateral) < 2.3) {
        targetSpd = Math.min(targetSpd, Math.max(0, playerPhysics.vLong * 0.9));
      }

      const accel = targetSpd > v.speed ? 2.6 : 5.8;
      v.speed += (targetSpd - v.speed) * Math.min(1, dt * accel);
      v.s += v.speed * dt;

      // Respawn vehicles smoothly around the player so the expressway always feels alive!
      if (v.s > this.spline.totalLength - 80) {
        v.s = 80;
      }
      const distFromPlayer = v.s - playerPhysics.s;
      if (distFromPlayer < -450) {
        v.s = Math.min(this.spline.totalLength - 120, playerPhysics.s + 520 + Math.random() * 480);
      } else if (distFromPlayer > 1400 && playerPhysics.s < this.spline.totalLength - 600) {
        v.s = Math.max(60, playerPhysics.s + 220 + Math.random() * 550);
      }

      // Place vehicle on banked 3D road deck
      const nf = this.spline.getFrameAt(v.s);
      v.mesh.position
        .copy(nf.position)
        .addScaledVector(nf.right, v.lateral);
      rotMat.makeBasis(nf.right, nf.up, nf.tangent.clone().negate());
      v.mesh.quaternion.setFromRotationMatrix(rotMat);

      // Spin wheels
      v.wheelSpin += (v.speed / 0.36) * dt;
      for (let w = 0; w < v.wheels.length; w++) {
        v.wheels[w].rotation.x = -v.wheelSpin;
      }

      // Close overtake Doppler air whoosh trigger!
      v.whooshCooldown = Math.max(0, v.whooshCooldown - dt);
      const dsPlayer = Math.abs(v.s - playerPhysics.s);
      const dlPlayer = Math.abs(v.lateral - playerPhysics.lateral);
      const relSpeed = Math.abs(playerPhysics.vLong - v.speed);
      if (dsPlayer < 4.5 && dlPlayer < 4.8 && relSpeed > 6.5 && v.whooshCooldown <= 0) {
        v.whooshCooldown = 2.4;
        if (audioEngine) {
          audioEngine.triggerPassingWhoosh(relSpeed, nf.tunnelFactor);
        }
      }
    }
  }
}
