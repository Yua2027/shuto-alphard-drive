import * as THREE from 'three';

/**
 * Lightweight 60fps pooled visual effects for high-speed crashes, wall scrapes,
 * aggressor viaduct falls, tunnel wrecks, and damaged Alphard radiator smoke/sparks.
 * Zero per-frame allocations — uses two pre-allocated InstancedMeshes (sparks + smoke).
 */
export class CrashEffects {
  constructor(scene) {
    this.scene = scene;
    this.dummy = new THREE.Object3D();
    this.tmpCol = new THREE.Color();

    // 1. Bright metallic impact sparks & debris pool (120 instances, additive glow)
    this.maxSparks = 120;
    const sparkGeo = new THREE.BoxGeometry(0.10, 0.08, 0.36);
    const sparkMat = new THREE.MeshBasicMaterial({
      color: 0xffb84d,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.sparkMesh = new THREE.InstancedMesh(sparkGeo, sparkMat, this.maxSparks);
    this.sparkMesh.frustumCulled = false;
    this.sparkMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    scene.add(this.sparkMesh);

    this.sparks = [];
    for (let i = 0; i < this.maxSparks; i++) {
      this.sparks.push({
        active: false,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        life: 0,
        maxLife: 0.5,
        scale: 1,
      });
      this.dummy.scale.set(0, 0, 0);
      this.dummy.updateMatrix();
      this.sparkMesh.setMatrixAt(i, this.dummy.matrix);
    }
    this.sparkCursor = 0;

    // 2. Smoke, tire skid cloud, & fire/steam puff pool (90 instances)
    this.maxSmoke = 90;
    const smokeGeo = new THREE.DodecahedronGeometry(0.45, 0);
    const smokeMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.52,
      depthWrite: false,
    });
    this.smokeMesh = new THREE.InstancedMesh(smokeGeo, smokeMat, this.maxSmoke);
    this.smokeMesh.frustumCulled = false;
    this.smokeMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    scene.add(this.smokeMesh);

    this.smokes = [];
    for (let i = 0; i < this.maxSmoke; i++) {
      this.smokes.push({
        active: false,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        life: 0,
        maxLife: 1.4,
        startScale: 0.4,
        endScale: 2.2,
      });
      this.dummy.scale.set(0, 0, 0);
      this.dummy.updateMatrix();
      this.smokeMesh.setMatrixAt(i, this.dummy.matrix);
      this.smokeMesh.setColorAt(i, this.tmpCol.setHex(0x22262e));
    }
    this.smokeCursor = 0;
  }

  /**
   * Emits a directional shower of bright orange-gold metallic sparks.
   */
  spawnSparks(worldPos, count = 14, baseVel = null, intensity = 1.0) {
    const n = Math.min(32, Math.max(2, Math.round(count)));
    for (let i = 0; i < n; i++) {
      const s = this.sparks[this.sparkCursor];
      this.sparkCursor = (this.sparkCursor + 1) % this.maxSparks;
      s.active = true;
      s.pos.copy(worldPos);
      s.pos.x += (Math.random() - 0.5) * 0.45;
      s.pos.y += Math.random() * 0.35;
      s.pos.z += (Math.random() - 0.5) * 0.45;

      const spread = 6.5 * intensity;
      s.vel.set(
        (Math.random() - 0.5) * spread * 2.0,
        2.0 + Math.random() * 6.5 * intensity,
        (Math.random() - 0.5) * spread * 2.0
      );
      if (baseVel) {
        s.vel.addScaledVector(baseVel, 0.35);
      }
      s.life = 0;
      s.maxLife = 0.28 + Math.random() * 0.42;
      s.scale = (0.7 + Math.random() * 0.9) * Math.min(1.8, 0.6 + intensity * 0.6);

      // Vary from white-hot core to fiery orange
      this.tmpCol.setHSL(0.06 + Math.random() * 0.06, 1.0, 0.58 + Math.random() * 0.32);
      this.sparkMesh.setColorAt(this.sparkCursor === 0 ? this.maxSparks - 1 : this.sparkCursor - 1, this.tmpCol);
    }
    if (this.sparkMesh.instanceColor) this.sparkMesh.instanceColor.needsUpdate = true;
  }

  /**
   * Emits a dark wreck smoke, white radiator steam, or fiery ember puff.
   */
  spawnSmoke(worldPos, type = 'dark', baseVel = null, scaleMult = 1.0) {
    const idx = this.smokeCursor;
    const p = this.smokes[idx];
    this.smokeCursor = (this.smokeCursor + 1) % this.maxSmoke;

    p.active = true;
    p.pos.copy(worldPos);
    p.pos.x += (Math.random() - 0.5) * 0.5;
    p.pos.y += Math.random() * 0.25;
    p.pos.z += (Math.random() - 0.5) * 0.5;

    p.vel.set(
      (Math.random() - 0.5) * 2.2,
      1.8 + Math.random() * 2.4,
      (Math.random() - 0.5) * 2.2
    );
    if (baseVel) {
      p.vel.addScaledVector(baseVel, 0.25);
    }
    p.life = 0;
    p.maxLife = type === 'fire' ? 0.45 + Math.random() * 0.35 : 0.95 + Math.random() * 0.8;
    p.startScale = (type === 'fire' ? 0.55 : 0.45) * scaleMult;
    p.endScale = (type === 'fire' ? 1.35 : 2.6) * scaleMult;

    if (type === 'steam') {
      this.tmpCol.setHex(0xcbd5e1);
    } else if (type === 'fire') {
      this.tmpCol.setHex(Math.random() > 0.4 ? 0xff5514 : 0xffaa22);
    } else {
      this.tmpCol.setHex(Math.random() > 0.5 ? 0x1a1d24 : 0x2a2f3a);
    }
    this.smokeMesh.setColorAt(idx, this.tmpCol);
    if (this.smokeMesh.instanceColor) this.smokeMesh.instanceColor.needsUpdate = true;
  }

  update(dt) {
    let sparksDirty = false;
    for (let i = 0; i < this.maxSparks; i++) {
      const s = this.sparks[i];
      if (!s.active) continue;
      sparksDirty = true;
      s.life += dt;
      if (s.life >= s.maxLife) {
        s.active = false;
        this.dummy.scale.set(0, 0, 0);
        this.dummy.updateMatrix();
        this.sparkMesh.setMatrixAt(i, this.dummy.matrix);
        continue;
      }
      s.vel.y -= 16.5 * dt;
      s.pos.addScaledVector(s.vel, dt);
      const t = 1.0 - s.life / s.maxLife;
      this.dummy.position.copy(s.pos);
      this.dummy.lookAt(s.pos.x + s.vel.x, s.pos.y + s.vel.y, s.pos.z + s.vel.z);
      this.dummy.scale.set(s.scale * t, s.scale * t, s.scale * (0.6 + t * 1.4));
      this.dummy.updateMatrix();
      this.sparkMesh.setMatrixAt(i, this.dummy.matrix);
    }
    if (sparksDirty) this.sparkMesh.instanceMatrix.needsUpdate = true;

    let smokeDirty = false;
    for (let i = 0; i < this.maxSmoke; i++) {
      const p = this.smokes[i];
      if (!p.active) continue;
      smokeDirty = true;
      p.life += dt;
      if (p.life >= p.maxLife) {
        p.active = false;
        this.dummy.scale.set(0, 0, 0);
        this.dummy.updateMatrix();
        this.smokeMesh.setMatrixAt(i, this.dummy.matrix);
        continue;
      }
      const prog = p.life / p.maxLife;
      p.pos.addScaledVector(p.vel, dt);
      p.vel.multiplyScalar(Math.exp(-dt * 1.8));
      const fade = prog < 0.15 ? prog / 0.15 : 1.0 - (prog - 0.15) / 0.85;
      const sc = THREE.MathUtils.lerp(p.startScale, p.endScale, prog) * Math.max(0.01, fade);
      this.dummy.position.copy(p.pos);
      this.dummy.rotation.set(prog * 1.8, prog * 2.2, i * 0.7);
      this.dummy.scale.setScalar(sc);
      this.dummy.updateMatrix();
      this.smokeMesh.setMatrixAt(i, this.dummy.matrix);
    }
    if (smokeDirty) this.smokeMesh.instanceMatrix.needsUpdate = true;
  }
}
