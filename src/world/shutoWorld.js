import * as THREE from 'three';
import { createHighwaySignTexture, createChevronTexture } from './signageBuilder.js';

/**
 * Builds the entire 9.8 km photorealistic 3D Shuto Expressway environment:
 *  - Banked/graded continuous PBR asphalt roadway (Bayshore -> Oi JCT -> Yamate Tunnel -> Ohashi Spiral -> Route 3 Shibuya)
 *  - Viaduct concrete crash barriers, steel box girders, elevated piers, and Shibuya translucent acoustic sound walls
 *  - Yamate Tunnel & Ohashi Spiral vaulted ceramic-tile + dark concrete enclosure with continuous LED strips
 *  - Blender-crafted instanced props: Jet Fans, Streetlamps, Overhead Trusses, Oi Port Cranes, Emergency Alcoves
 *  - Custom animated Tokyo Bay GLSL water shader with Fresnel sky & sunset reflections
 *  - Iconic Tokyo landmarks: Rainbow Bridge silhouette, Ohashi JCT drum, Shibuya Scramble Square, Cerulean Tower, Tokyo Tower!
 */

const SIGN_DEFS = [
  { s: 320, bg: '#005ca9', routeCode: 'B', routeColor: '#005ca9', titleJa: '湾岸線 西行', subJa: '大井JCT ・ 羽田方面', titleEn: 'BAYSHORE ROUTE / OI JCT', distance: '2.2km', arrow: '↑' },
  { s: 1380, bg: '#006837', routeCode: 'C2', routeColor: '#006837', titleJa: '大井JCT  山手トンネル', subJa: '渋谷 ・ 新宿 ・ 池袋方面', titleEn: 'OI JCT — YAMATE TUNNEL / SHIBUYA', distance: '1.2km', arrow: '↖' },
  { s: 2350, bg: '#006837', routeCode: 'C2', routeColor: '#006837', titleJa: '大井JCT  中央環状線', subJa: '山手トンネル 進入', titleEn: 'CENTRAL CIRCULAR C2 / YAMATE TUNNEL', distance: '200m', arrow: '↖' },
  { s: 3035, isVms: true, titleJa: '山手トンネル 進入  点灯確認', subJa: '大橋JCT 渋滞なし  所要3分' },
  { s: 4100, bg: '#006837', routeCode: 'C2', routeColor: '#006837', titleJa: '山手トンネル  C2', subJa: '大橋JCT  3号渋谷線 接続', titleEn: 'YAMATE TUNNEL — OHASHI JCT', distance: '2.0km', arrow: '↑' },
  { s: 5250, bg: '#006837', routeCode: '3', routeColor: '#006837', titleJa: '大橋JCT  3号渋谷線', subJa: '渋谷 ・ 用賀 ・ 東名方面', titleEn: 'OHASHI JCT — SHIBUYA / YOGA', distance: '800m', arrow: '↖' },
  { s: 5980, isVms: true, titleJa: '大橋JCT 螺旋ループ 急カーブ', subJa: '速度 40km/h 厳守  左急旋回' },
  { s: 7520, bg: '#006837', routeCode: '3', routeColor: '#006837', titleJa: '3号渋谷線  合流', subJa: '渋谷 ・ 池尻 ・ 用賀方面', titleEn: 'ROUTE 3 SHIBUYA LINE', distance: '', arrow: '↑' },
  { s: 8450, bg: '#006837', routeCode: '3', routeColor: '#006837', titleJa: '渋谷  出口  500m', subJa: '六本木 ・ 谷町JCT 方面', titleEn: 'SHIBUYA EXIT / TANI-MACHI', distance: '500m', arrow: '↗' },
  { s: 9450, bg: '#006837', routeCode: '3', routeColor: '#006837', titleJa: '渋谷  ゴール地点', subJa: 'SHUTO ALPHARD DRIVE FINISH', titleEn: 'SHIBUYA TERMINAL SECTION', distance: '300m', arrow: '↑' },
];

export class ShutoWorld {
  constructor(scene, spline, baseUrl) {
    this.scene = scene;
    this.spline = spline;
    this.baseUrl = baseUrl;
    this.group = new THREE.Group();
    this.scene.add(this.group);

    this.waterUniforms = null;
    this.buildingMat = null;
    this.lampGlowMat = null;
    this.tunnelStripMat = null;
    this.spiralStripMat = null;
    this.beaconMats = [];

    this._loadTextures();
    this._buildRoadwayAndBarriers();
    this._buildTunnelVault();
    this._buildWater();
    this._buildUrbanSkylineAndLandmarks();
  }

  _tex(name, repeatX = 1, repeatY = 1, isColor = true) {
    const loader = new THREE.TextureLoader();
    const t = loader.load(`${this.baseUrl}textures/${name}`);
    t.wrapS = THREE.RepeatWrapping;
    t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(repeatX, repeatY);
    t.anisotropy = 16;
    if (isColor) t.colorSpace = THREE.SRGBColorSpace;
    return t;
  }

  _loadTextures() {
    this.asphaltAlbedo = this._tex('asphalt_albedo.jpg', 1, 1, true);
    this.asphaltNormal = this._tex('asphalt_normal.png', 1, 1, false);
    this.asphaltRough = this._tex('asphalt_roughness.jpg', 1, 1, false);

    this.tunnelAlbedo = this._tex('tunnel_wall_albedo.jpg', 1, 1, true);
    this.tunnelNormal = this._tex('tunnel_wall_normal.png', 1, 1, false);
    this.tunnelRough = this._tex('tunnel_wall_roughness.jpg', 1, 1, false);

    this.barrierAlbedo = this._tex('barrier_concrete_albedo.jpg', 1, 1, true);
    this.barrierNormal = this._tex('barrier_concrete_normal.png', 1, 1, false);

    this.buildingAlbedo = this._tex('building_albedo.jpg', 1, 1, true);
    this.buildingEmissive = this._tex('building_emissive.jpg', 1, 1, true);
    this.buildingRough = this._tex('building_roughness.jpg', 1, 1, false);
  }

  /**
   * Extrude continuous banked asphalt deck, concrete side barriers, viaduct box girders,
   * elevated support piers, and translucent Shibuya acoustic noise walls.
   */
  _buildRoadwayAndBarriers() {
    const samples = this.spline.samples;
    const n = samples.length;

    // --- 1. Main Asphalt Deck ---
    const roadPos = [];
    const roadNorm = [];
    const roadUv = [];
    const roadIdx = [];

    for (let i = 0; i < n; i++) {
      const f = samples[i];
      const hw = f.halfWidth;
      const pL = f.position.clone().addScaledVector(f.right, -hw);
      const pR = f.position.clone().addScaledVector(f.right, hw);
      const vCoord = f.s / 18.0; // 18m UV repeat for Japanese lane dashes

      roadPos.push(pL.x, pL.y, pL.z, pR.x, pR.y, pR.z);
      roadNorm.push(f.up.x, f.up.y, f.up.z, f.up.x, f.up.y, f.up.z);
      roadUv.push(0, vCoord, 1, vCoord);

      if (i < n - 1) {
        const a = i * 2;
        const b = a + 1;
        const c = a + 2;
        const d = a + 3;
        roadIdx.push(a, b, d, a, d, c);
      }
    }

    const roadGeo = new THREE.BufferGeometry();
    roadGeo.setAttribute('position', new THREE.Float32BufferAttribute(roadPos, 3));
    roadGeo.setAttribute('normal', new THREE.Float32BufferAttribute(roadNorm, 3));
    roadGeo.setAttribute('uv', new THREE.Float32BufferAttribute(roadUv, 2));
    roadGeo.setIndex(roadIdx);

    const roadMat = new THREE.MeshStandardMaterial({
      map: this.asphaltAlbedo,
      normalMap: this.asphaltNormal,
      normalScale: new THREE.Vector2(0.14, 0.14), // Fine dry asphalt grain — zero puddle distortion!
      roughnessMap: this.asphaltRough,
      roughness: 0.96,
      metalness: 0.04,
    });
    const roadMesh = new THREE.Mesh(roadGeo, roadMat);
    roadMesh.receiveShadow = true;
    this.group.add(roadMesh);

    // --- 2. Continuous Left & Right Concrete Parapet Barriers + Viaduct Underside ---
    const barPos = [];
    const barUv = [];
    const barIdx = [];

    // Profile cross-section around road deck: left wall + underside + right wall
    const buildBarrierSide = (sideSign) => {
      const baseVertexOffset = barPos.length / 3;
      // 4 points per cross-section: bottom-inner, top-inner, top-outer, bottom-outer
      const prof = [
        [0.0, 0.0],
        [0.08, 1.05],
        [0.48, 1.05],
        [0.52, -1.65],
      ];
      for (let i = 0; i < n; i++) {
        const f = samples[i];
        const hw = f.halfWidth;
        const uCoord = f.s / 12.0;
        for (let k = 0; k < prof.length; k++) {
          const lat = sideSign * (hw + prof[k][0]);
          const h = prof[k][1];
          const p = f.position
            .clone()
            .addScaledVector(f.right, lat)
            .addScaledVector(f.up, h);
          barPos.push(p.x, p.y, p.z);
          barUv.push(uCoord, k / 3);
        }
        if (i < n - 1) {
          const r0 = baseVertexOffset + i * 4;
          const r1 = r0 + 4;
          for (let k = 0; k < 3; k++) {
            if (sideSign > 0) {
              barIdx.push(r0 + k, r1 + k, r1 + k + 1, r0 + k, r1 + k + 1, r0 + k + 1);
            } else {
              barIdx.push(r0 + k, r0 + k + 1, r1 + k + 1, r0 + k, r1 + k + 1, r1 + k);
            }
          }
        }
      }
    };
    buildBarrierSide(-1);
    buildBarrierSide(1);

    const barGeo = new THREE.BufferGeometry();
    barGeo.setAttribute('position', new THREE.Float32BufferAttribute(barPos, 3));
    barGeo.setAttribute('uv', new THREE.Float32BufferAttribute(barUv, 2));
    barGeo.setIndex(barIdx);
    barGeo.computeVertexNormals();

    const barMat = new THREE.MeshStandardMaterial({
      map: this.barrierAlbedo,
      normalMap: this.barrierNormal,
      normalScale: new THREE.Vector2(0.7, 0.7),
      roughness: 0.85,
      metalness: 0.05,
    });
    const barMesh = new THREE.Mesh(barGeo, barMat);
    barMesh.receiveShadow = true;
    barMesh.castShadow = true;
    this.group.add(barMesh);

    // --- 3. Route 3 Shibuya Translucent Polycarbonate Sound-Barrier Walls (7460m - 9800m) ---
    const sbPos = [];
    const sbIdx = [];
    for (const sideSign of [-1, 1]) {
      const startI = Math.floor(7460 / this.spline.stepSize);
      const vBase = sbPos.length / 3;
      let count = 0;
      for (let i = startI; i < n; i++) {
        const f = samples[i];
        const lat = sideSign * (f.halfWidth + 0.16);
        const pBot = f.position.clone().addScaledVector(f.right, lat).addScaledVector(f.up, 1.05);
        const pTop = f.position.clone().addScaledVector(f.right, lat).addScaledVector(f.up, 3.25);
        sbPos.push(pBot.x, pBot.y, pBot.z, pTop.x, pTop.y, pTop.z);
        if (count > 0) {
          const a = vBase + (count - 1) * 2;
          const b = a + 1;
          const c = a + 2;
          const d = a + 3;
          if (sideSign > 0) sbIdx.push(a, c, d, a, d, b);
          else sbIdx.push(a, b, d, a, d, c);
        }
        count++;
      }
    }
    const sbGeo = new THREE.BufferGeometry();
    sbGeo.setAttribute('position', new THREE.Float32BufferAttribute(sbPos, 3));
    sbGeo.setIndex(sbIdx);
    sbGeo.computeVertexNormals();
    const sbMat = new THREE.MeshPhysicalMaterial({
      color: 0x7ba4b8,
      roughness: 0.18,
      metalness: 0.1,
      transparent: true,
      opacity: 0.34,
      side: THREE.DoubleSide,
    });
    this.group.add(new THREE.Mesh(sbGeo, sbMat));

    // --- 4. Elevated Viaduct Concrete Piers (Bayshore & Shibuya sections) ---
    const pierGeo = new THREE.BoxGeometry(2.6, 36, 2.2);
    const pierMat = new THREE.MeshStandardMaterial({ color: 0x62666c, roughness: 0.9 });
    const pierMatrices = [];
    const dummy = new THREE.Object3D();

    for (let s = 80; s < this.spline.totalLength - 40; s += 56) {
      if (s > 2750 && s < 7460) continue; // skip underground/spiral
      const f = this.spline.getFrameAt(s);
      dummy.position.set(f.position.x, f.position.y - 19.2, f.position.z);
      dummy.rotation.set(0, Math.atan2(-f.tangent.x, -f.tangent.z), 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      pierMatrices.push(dummy.matrix.clone());
    }
    const pierInst = new THREE.InstancedMesh(pierGeo, pierMat, pierMatrices.length);
    pierMatrices.forEach((m, idx) => pierInst.setMatrixAt(idx, m));
    this.group.add(pierInst);

    // --- 5. Metallic Viaduct Expansion Joints (高架橋の金属製継ぎ目 every 32m, synced with suspension bump!) ---
    const jointGeo = new THREE.BoxGeometry(1.0, 0.025, 0.34);
    const jointMat = new THREE.MeshStandardMaterial({
      color: 0x3b4048,
      metalness: 0.85,
      roughness: 0.36,
    });
    const jointMats = [];
    const rotMat = new THREE.Matrix4();
    for (let s = 32; s < this.spline.totalLength - 32; s += 32) {
      const f = this.spline.getFrameAt(s);
      if (f.tunnelFactor > 0.35) continue; // elevated viaducts only
      dummy.position.copy(f.position).addScaledVector(f.up, 0.014);
      rotMat.makeBasis(f.right, f.up, f.tangent.clone().negate());
      dummy.quaternion.setFromRotationMatrix(rotMat);
      dummy.scale.set(f.halfWidth * 1.98, 1, 1);
      dummy.updateMatrix();
      jointMats.push(dummy.matrix.clone());
    }
    const jointInst = new THREE.InstancedMesh(jointGeo, jointMat, jointMats.length);
    jointMats.forEach((m, idx) => jointInst.setMatrixAt(idx, m));
    this.group.add(jointInst);

    // --- 6. High-Contrast Reflective Shoulder Delineators (Cat's-Eyes — brighter inside Yamate Tunnel!) ---
    const delGeo = new THREE.BoxGeometry(0.10, 0.18, 0.42);
    const delMatOpen = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.4, 0.95, 0.25) });
    const delMatTunnel = new THREE.MeshBasicMaterial({ color: new THREE.Color(2.2, 1.35, 0.22) });
    const delOpenMats = [];
    const delTunMats = [];
    for (let s = 16; s < this.spline.totalLength - 16; s += 16) {
      const f = this.spline.getFrameAt(s);
      const yaw = Math.atan2(-f.tangent.x, -f.tangent.z);
      for (const side of [-1, 1]) {
        dummy.position
          .copy(f.position)
          .addScaledVector(f.right, side * (f.halfWidth + 0.02))
          .addScaledVector(f.up, 0.88);
        dummy.rotation.set(0, yaw, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        if (f.tunnelFactor > 0.25) delTunMats.push(dummy.matrix.clone());
        else delOpenMats.push(dummy.matrix.clone());
      }
    }
    const delInstOpen = new THREE.InstancedMesh(delGeo, delMatOpen, delOpenMats.length);
    delOpenMats.forEach((m, idx) => delInstOpen.setMatrixAt(idx, m));
    this.group.add(delInstOpen);

    const delInstTun = new THREE.InstancedMesh(delGeo, delMatTunnel, delTunMats.length);
    delTunMats.forEach((m, idx) => delInstTun.setMatrixAt(idx, m));
    this.group.add(delInstTun);
  }

  /**
   * Extrude Yamate Tunnel & Ohashi Spiral continuous arched/box enclosure,
   * recessed LED ceiling strips, concrete portal arches, and Ohashi JCT curve chevrons!
   */
  _buildTunnelVault() {
    const startS = 3050;
    const endS = 7440;
    const iStart = Math.floor(startS / this.spline.stepSize);
    const iEnd = Math.min(this.spline.samples.length - 1, Math.ceil(endS / this.spline.stepSize));

    // Arched Japanese highway shield/box tunnel cross section (9 angular points from left curb -> vault -> right curb)
    // Coordinates as (lateralMultiplier, heightMeters)
    const archProfile = [
      [-1.02, 0.0],
      [-1.02, 2.2],
      [-0.98, 3.85],
      [-0.78, 5.10],
      [-0.35, 5.65],
      [0.0, 5.80],
      [0.35, 5.65],
      [0.78, 5.10],
      [0.98, 3.85],
      [1.02, 2.2],
      [1.02, 0.0],
    ];
    const pLen = archProfile.length;

    const pos = [];
    const uv = [];
    const idx = [];
    const nStations = iEnd - iStart + 1;

    for (let k = 0; k < nStations; k++) {
      const f = this.spline.samples[iStart + k];
      const hw = f.halfWidth + 0.35;
      const uVal = (f.s - startS) / 14.0;

      for (let j = 0; j < pLen; j++) {
        const [latM, h] = archProfile[j];
        const p = f.position
          .clone()
          .addScaledVector(f.right, latM * hw)
          .addScaledVector(f.up, h);
        pos.push(p.x, p.y, p.z);
        // v = 0 at curb, v = 1 at ceiling crown (symmetric left & right walls!)
        const vWall = Math.min(1.0, h / 5.8);
        uv.push(uVal, vWall);
      }

      if (k < nStations - 1) {
        const r0 = k * pLen;
        const r1 = (k + 1) * pLen;
        for (let j = 0; j < pLen - 1; j++) {
          // Winding faces INWARD toward the roadway!
          idx.push(r0 + j, r0 + j + 1, r1 + j + 1, r0 + j, r1 + j + 1, r1 + j);
        }
      }
    }

    const tunGeo = new THREE.BufferGeometry();
    tunGeo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    tunGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    tunGeo.setIndex(idx);
    tunGeo.computeVertexNormals();

    const tunMat = new THREE.MeshStandardMaterial({
      map: this.tunnelAlbedo,
      emissiveMap: this.tunnelAlbedo,
      emissive: new THREE.Color(0x2d2720), // Subtle indirect tunnel light bounce — eliminates pitch-black curve voids!
      emissiveIntensity: 0.42,
      normalMap: this.tunnelNormal,
      normalScale: new THREE.Vector2(0.85, 0.85),
      roughnessMap: this.tunnelRough,
      roughness: 0.88,
      metalness: 0.05,
      side: THREE.DoubleSide,
    });
    const tunMesh = new THREE.Mesh(tunGeo, tunMat);
    this.group.add(tunMesh);

    // --- Concrete Entrance & Exit Portals (Oi JCT South Portal & Ohashi JCT Upper Exit) ---
    const portalMat = new THREE.MeshStandardMaterial({ color: 0x4b4f56, roughness: 0.9 });
    for (const ps of [startS, endS]) {
      const f = this.spline.getFrameAt(ps);
      const portalGrp = new THREE.Group();
      portalGrp.position.copy(f.position);
      const m4 = new THREE.Matrix4().makeBasis(f.right, f.up, f.tangent.clone().negate());
      portalGrp.quaternion.setFromRotationMatrix(m4);

      const hw = f.halfWidth + 1.2;
      const topBeam = new THREE.Mesh(new THREE.BoxGeometry(hw * 2 + 4, 2.8, 3.6), portalMat);
      topBeam.position.set(0, 6.8, 0);
      portalGrp.add(topBeam);

      for (const s of [-1, 1]) {
        const wing = new THREE.Mesh(new THREE.BoxGeometry(2.4, 8.2, 4.2), portalMat);
        wing.position.set(s * (hw + 0.8), 4.0, 0);
        portalGrp.add(wing);
      }
      this.group.add(portalGrp);
    }

    // --- Recessed Continuous Tunnel LED Strips (Yamate Cool-Warm White + Ohashi Spiral Amber Sodium!) ---
    const stripGeo = new THREE.BoxGeometry(0.24, 0.14, 5.2);
    this.tunnelStripMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.9, 1.8, 1.55) });
    this.spiralStripMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(2.1, 1.35, 0.45) });

    const yamateMats = [];
    const spiralMats = [];
    const dummy = new THREE.Object3D();
    const rotMat = new THREE.Matrix4();

    for (let s = startS + 10; s < endS - 10; s += 13) {
      const f = this.spline.getFrameAt(s);
      rotMat.makeBasis(f.right, f.up, f.tangent.clone().negate());
      for (const side of [-1, 1]) {
        dummy.position
          .copy(f.position)
          .addScaledVector(f.right, side * (f.halfWidth * 0.72))
          .addScaledVector(f.up, 5.05);
        dummy.quaternion.setFromRotationMatrix(rotMat);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        if (s < 6060) yamateMats.push(dummy.matrix.clone());
        else spiralMats.push(dummy.matrix.clone());
      }
    }

    const yamInst = new THREE.InstancedMesh(stripGeo, this.tunnelStripMat, yamateMats.length);
    yamateMats.forEach((m, i) => yamInst.setMatrixAt(i, m));
    this.group.add(yamInst);

    const spiInst = new THREE.InstancedMesh(stripGeo, this.spiralStripMat, spiralMats.length);
    spiralMats.forEach((m, i) => spiInst.setMatrixAt(i, m));
    this.group.add(spiInst);

    // --- Ohashi JCT Iconic Yellow/Black Reflective Chevron Guides Along Outer Spiral Wall! ---
    const chevTex = createChevronTexture();
    const chevMat = new THREE.MeshBasicMaterial({
      map: chevTex,
      color: new THREE.Color(1.35, 1.25, 0.95),
      side: THREE.DoubleSide,
    });
    const chevGeo = new THREE.PlaneGeometry(3.0, 1.22);
    const chevMatrices = [];
    for (let s = 6040; s <= 7380; s += 18) {
      const f = this.spline.getFrameAt(s);
      // Outer wall of left-turning spiral is RIGHT wall (+right); right-handed basis facing inward (-right):
      // X = f.tangent, Y = f.up, Z = X x Y = +f.right (and DoubleSide ensures crisp visibility from both sides!)
      dummy.position
        .copy(f.position)
        .addScaledVector(f.right, f.halfWidth + 0.02)
        .addScaledVector(f.up, 2.05);
      rotMat.makeBasis(f.tangent.clone().negate(), f.up, f.right.clone().negate());
      dummy.quaternion.setFromRotationMatrix(rotMat);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      chevMatrices.push(dummy.matrix.clone());
    }
    const chevInst = new THREE.InstancedMesh(chevGeo, chevMat, chevMatrices.length);
    chevMatrices.forEach((m, i) => chevInst.setMatrixAt(i, m));
    this.group.add(chevInst);
  }

  /**
   * Custom Animated GLSL Tokyo Bay Ocean Water Plane along Bayshore Route (y = 0).
   */
  _buildWater() {
    this.waterUniforms = {
      uTime: { value: 0 },
      uSunDir: { value: new THREE.Vector3(-0.6, 0.18, -0.78).normalize() },
      uSunColor: { value: new THREE.Color(1.0, 0.62, 0.32) },
      uSkyColor: { value: new THREE.Color(0x1e3554) },
      uWaterDeep: { value: new THREE.Color(0x071525) },
    };

    const waterMat = new THREE.ShaderMaterial({
      uniforms: this.waterUniforms,
      vertexShader: /* glsl */ `
        varying vec3 vWorldPos;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldPos = wp.xyz;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform vec3 uSunDir;
        uniform vec3 uSunColor;
        uniform vec3 uSkyColor;
        uniform vec3 uWaterDeep;
        varying vec3 vWorldPos;

        float wave(vec2 p, float t) {
          float w = 0.0;
          w += sin(p.x * 0.09 + t * 1.1) * cos(p.y * 0.07 - t * 0.8) * 0.5;
          w += sin(p.x * 0.23 - p.y * 0.19 + t * 1.8) * 0.25;
          w += sin(p.x * 0.51 + p.y * 0.44 - t * 2.4) * 0.12;
          return w;
        }

        void main() {
          vec2 p = vWorldPos.xz;
          float eps = 0.35;
          float h0 = wave(p, uTime);
          float hx = wave(p + vec2(eps, 0.0), uTime);
          float hz = wave(p + vec2(0.0, eps), uTime);
          vec3 N = normalize(vec3((h0 - hx) * 0.18, 1.0, (h0 - hz) * 0.18));

          vec3 V = normalize(cameraPosition - vWorldPos);
          float fresnel = pow(1.0 - max(dot(N, V), 0.0), 4.0);
          vec3 col = mix(uWaterDeep, uSkyColor, clamp(fresnel * 1.15 + 0.08, 0.0, 1.0));

          // Sun specular sparkle across Tokyo Bay waves
          vec3 H = normalize(uSunDir + V);
          float spec = pow(max(dot(N, H), 0.0), 220.0) * 2.6 + pow(max(dot(N, H), 0.0), 24.0) * 0.25;
          col += uSunColor * spec;

          // Distance atmospheric horizon blend (use deep atmospheric twilight slate instead of harsh orange)
          float dist = length(cameraPosition - vWorldPos);
          float fogF = smoothstep(550.0, 2900.0, dist);
          col = mix(col, uSkyColor * 0.52, fogF);

          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });

    const waterMesh = new THREE.Mesh(new THREE.PlaneGeometry(5500, 6200), waterMat);
    waterMesh.rotation.x = -Math.PI * 0.5;
    waterMesh.position.set(1100, 0.0, -1450);
    this.group.add(waterMesh);
  }

  /**
   * Builds Tokyo's urban ground plane, Shibuya skyscraper corridor, Rainbow Bridge across Tokyo Bay,
   * Oi Wharf industrial container stacks, and Tokyo Tower glowing on the skyline!
   */
  _buildUrbanSkylineAndLandmarks() {
    const landMat = new THREE.MeshStandardMaterial({ color: 0x15181e, roughness: 0.94 });
    const wharf = new THREE.Mesh(new THREE.BoxGeometry(900, 3.0, 3400), landMat);
    wharf.position.set(-485, 0.8, -1400);
    this.group.add(wharf);

    // Urban city ground under Shibuya Route 3
    const shibStart = this.spline.getFrameAt(7550).position;
    const shibEnd = this.spline.getFrameAt(9600).position;
    const shibMid = new THREE.Vector3().addVectors(shibStart, shibEnd).multiplyScalar(0.5);
    const cityGround = new THREE.Mesh(new THREE.PlaneGeometry(4200, 4200), landMat);
    cityGround.rotation.x = -Math.PI * 0.5;
    cityGround.position.set(shibMid.x, 0.2, shibMid.z);
    this.group.add(cityGround);

    // Photorealistic Instanced Tokyo Skyscrapers (Shibuya Corridor + Distant Odaiba Skyline!)
    this.buildingMat = new THREE.MeshStandardMaterial({
      map: this.buildingAlbedo,
      emissiveMap: this.buildingEmissive,
      emissive: new THREE.Color(0xfff1dc),
      emissiveIntensity: 1.25,
      roughnessMap: this.buildingRough,
      roughness: 0.55,
      metalness: 0.35,
    });

    const bldgGeo = new THREE.BoxGeometry(1, 1, 1);
    bldgGeo.translate(0, 0.5, 0);

    const bldgMatrices = [];
    const dummy = new THREE.Object3D();
    let seed = 1337;
    const rand = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };

    // Dense Shibuya / Ikejiri skyscrapers flanking Route 3 (7460m -> 9750m)
    for (let s = 7460; s < 9760; s += 38) {
      const f = this.spline.getFrameAt(s);
      const roadYaw = Math.atan2(-f.tangent.x, -f.tangent.z);
      for (const side of [-1, 1]) {
        for (let row = 0; row < 2; row++) {
          const offset = (row === 0 ? 26 : 64) + rand() * 24;
          const pos = f.position.clone().addScaledVector(f.right, side * offset);
          const w = 16 + rand() * 26;
          const d = 16 + rand() * 26;
          const shibBoost = s > 8150 && s < 9550 ? 1.75 : 1.0;
          const h = (32 + Math.pow(rand(), 1.4) * 125) * shibBoost;
          dummy.position.set(pos.x, 0.0, pos.z);
          dummy.rotation.set(0, roadYaw + (rand() - 0.5) * 0.12, 0);
          dummy.scale.set(w, h, d);
          dummy.updateMatrix();
          bldgMatrices.push(dummy.matrix.clone());
        }
      }
    }

    // Distant Odaiba / Minato-ku Waterfront Skyline across Tokyo Bay (+X side of Bayshore!)
    for (let i = 0; i < 42; i++) {
      const z = -220 - i * 68 + (rand() - 0.5) * 40;
      const x = 620 + rand() * 520;
      dummy.position.set(x, 0.0, z);
      dummy.rotation.set(0, rand() * 0.4, 0);
      dummy.scale.set(24 + rand() * 34, 48 + rand() * 145, 24 + rand() * 34);
      dummy.updateMatrix();
      bldgMatrices.push(dummy.matrix.clone());
    }

    const bldgInst = new THREE.InstancedMesh(bldgGeo, this.buildingMat, bldgMatrices.length);
    bldgMatrices.forEach((m, i) => bldgInst.setMatrixAt(i, m));
    this.group.add(bldgInst);

    // --- Blinking Red Rooftop Aviation Obstruction Lights (航空障害灯) on tall towers (> 60m)! ---
    const beaconGeo = new THREE.SphereGeometry(1.15, 8, 8);
    // 2 async blinking groups so Tokyo skyline pulses organically!
    this.beaconMats = [
      new THREE.MeshBasicMaterial({ color: new THREE.Color(2.6, 0.12, 0.08) }),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(2.6, 0.12, 0.08) }),
    ];
    const beaconGroups = [[], []];
    const tmpPos = new THREE.Vector3();
    const tmpQuat = new THREE.Quaternion();
    const tmpScale = new THREE.Vector3();
    bldgMatrices.forEach((mat4, idx) => {
      mat4.decompose(tmpPos, tmpQuat, tmpScale);
      if (tmpScale.y >= 62) {
        dummy.position.set(tmpPos.x, tmpScale.y + 1.6, tmpPos.z);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        beaconGroups[idx % 2].push(dummy.matrix.clone());
      }
    });
    beaconGroups.forEach((arr, gIdx) => {
      if (arr.length === 0) return;
      const inst = new THREE.InstancedMesh(beaconGeo, this.beaconMats[gIdx], arr.length);
      arr.forEach((m, i) => inst.setMatrixAt(i, m));
      this.group.add(inst);
    });

    // Authentic Oi Container Terminal Logistics Warehouses & Colored Shipping Containers (Left of Bayshore!)
    const whMat = new THREE.MeshStandardMaterial({ color: 0x262c36, roughness: 0.78, metalness: 0.28 });
    const whMatrices = [];
    for (let s = 140; s < 2420; s += 95) {
      const f = this.spline.getFrameAt(s);
      const pos = f.position.clone().addScaledVector(f.right, -(56 + rand() * 55));
      dummy.position.set(pos.x, 2.0, pos.z);
      dummy.rotation.set(0, Math.atan2(-f.tangent.x, -f.tangent.z), 0);
      dummy.scale.set(34 + rand() * 20, 14 + rand() * 14, 48 + rand() * 32);
      dummy.updateMatrix();
      whMatrices.push(dummy.matrix.clone());
    }
    const whInst = new THREE.InstancedMesh(bldgGeo, whMat, whMatrices.length);
    whMatrices.forEach((m, i) => whInst.setMatrixAt(i, m));
    this.group.add(whInst);

    // Shipping container stacks (maritime red, ocean blue, evergreen teal)
    const contColors = [0x9b2c2c, 0x1e40af, 0x166534, 0xb45309];
    const contGeo = new THREE.BoxGeometry(2.6, 2.7, 12.2);
    const contMats = contColors.map((c) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.65, metalness: 0.25 }));
    const contBuckets = contColors.map(() => []);
    for (let s = 120; s < 2350; s += 42) {
      const f = this.spline.getFrameAt(s);
      const roadYaw = Math.atan2(-f.tangent.x, -f.tangent.z);
      for (let tier = 0; tier < 3; tier++) {
        const pos = f.position.clone().addScaledVector(f.right, -(24 + (tier % 2) * 3.2));
        dummy.position.set(pos.x, 3.6 + tier * 2.75, pos.z);
        dummy.rotation.set(0, roadYaw, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        contBuckets[Math.floor(rand() * contColors.length)].push(dummy.matrix.clone());
      }
    }
    contBuckets.forEach((arr, bIdx) => {
      if (arr.length === 0) return;
      const inst = new THREE.InstancedMesh(contGeo, contMats[bIdx], arr.length);
      arr.forEach((m, i) => inst.setMatrixAt(i, m));
      this.group.add(inst);
    });

    // --- 3. Iconic Distant Rainbow Bridge Silhouette Across Tokyo Bay! ---
    this._buildRainbowBridge(new THREE.Vector3(560, 0, -1350));

    // --- 4. Iconic Tokyo Tower Glowing on the Eastern Horizon from Route 3 Shibuya! ---
    const shibView = this.spline.getFrameAt(8750);
    const towerPos = shibView.position
      .clone()
      .addScaledVector(shibView.right, 340)
      .addScaledVector(shibView.tangent, 380);
    towerPos.y = 0;
    this._buildTokyoTower(towerPos);

    // --- 5. Iconic Shibuya Scramble Square Hero Tower & Neon Accents ---
    const scramF = this.spline.getFrameAt(9100);
    const scramPos = scramF.position.clone().addScaledVector(scramF.right, -54);
    const heroTower = new THREE.Mesh(new THREE.BoxGeometry(34, 232, 46), this.buildingMat);
    heroTower.position.set(scramPos.x, 116, scramPos.z);
    this.group.add(heroTower);
    // Glowing sky-deck crown band on Shibuya Scramble Square
    const crownGlow = new THREE.Mesh(
      new THREE.BoxGeometry(35.2, 4.0, 47.2),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(1.4, 1.8, 2.4) })
    );
    crownGlow.position.set(scramPos.x, 229, scramPos.z);
    this.group.add(crownGlow);

    // Vibrant subtle Shibuya urban LED billboards flanking the elevated deck
    const neonColors = [0x38bdf8, 0xf43f5e, 0xfbbf24, 0x34d399, 0x60a5fa];
    for (let i = 0; i < 16; i++) {
      const s = 7850 + i * 115;
      const f = this.spline.getFrameAt(s);
      const side = i % 2 === 0 ? -1 : 1;
      const pos = f.position
        .clone()
        .addScaledVector(f.right, side * 24)
        .addScaledVector(f.up, 8 + (i % 3) * 10);
      const c = new THREE.Color(neonColors[i % neonColors.length]).multiplyScalar(1.8);
      const board = new THREE.Mesh(
        new THREE.BoxGeometry(0.6, 8 + (i % 3) * 3, 14 + (i % 2) * 6),
        new THREE.MeshBasicMaterial({ color: c })
      );
      board.position.copy(pos);
      board.rotation.y = Math.atan2(-f.tangent.x, -f.tangent.z);
      this.group.add(board);
    }
  }

  _buildRainbowBridge(center) {
    const grp = new THREE.Group();
    grp.position.copy(center);
    grp.rotation.y = 0.28;
    const towerMat = new THREE.MeshStandardMaterial({
      color: 0xe6eaf0,
      emissive: 0x3a485c,
      emissiveIntensity: 0.7,
      roughness: 0.4,
    });
    const cableGlow = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.6, 1.85, 2.2) });

    // Twin iconic white suspension bridge towers (126m tall)
    for (const tz of [-260, 260]) {
      for (const tx of [-18, 18]) {
        const leg = new THREE.Mesh(new THREE.BoxGeometry(6, 126, 7), towerMat);
        leg.position.set(tx, 63, tz);
        grp.add(leg);
      }
      for (const ty of [48, 86, 118]) {
        const cross = new THREE.Mesh(new THREE.BoxGeometry(40, 5.5, 6), towerMat);
        cross.position.set(0, ty, tz);
        grp.add(cross);
      }
    }
    // Bridge deck + illuminated suspension cables
    const deck = new THREE.Mesh(new THREE.BoxGeometry(36, 7, 1080), towerMat);
    deck.position.set(0, 44, 0);
    grp.add(deck);

    // Main catenary cable illuminated pearls
    for (let i = -24; i <= 24; i++) {
      const z = i * 21;
      const t = Math.abs(z) / 260;
      const y = z >= -260 && z <= 260 ? 52 + 70 * t * t : Math.max(46, 122 - (Math.abs(z) - 260) * 0.3);
      for (const tx of [-18, 18]) {
        const bulb = new THREE.Mesh(new THREE.SphereGeometry(1.8, 6, 6), cableGlow);
        bulb.position.set(tx, y, z);
        grp.add(bulb);
      }
    }
    this.group.add(grp);
  }

  _buildTokyoTower(pos) {
    const grp = new THREE.Group();
    grp.position.copy(pos);
    const orangeGlow = new THREE.MeshStandardMaterial({
      color: 0xff4b1f,
      emissive: 0xff4a18,
      emissiveIntensity: 1.8,
      roughness: 0.5,
    });
    const whiteGlow = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: 0xffeedd,
      emissiveIntensity: 1.3,
      roughness: 0.5,
    });

    // Iconic tapered red-and-white banded 333m silhouette
    const segs = [
      [0, 75, 42, 24, orangeGlow],
      [75, 145, 24, 15, whiteGlow],
      [145, 162, 22, 22, orangeGlow], // Main observation deck
      [162, 235, 13, 7, orangeGlow],
      [235, 250, 11, 11, whiteGlow],  // Top deck
      [250, 333, 5, 1.2, orangeGlow], // Spire antenna
    ];
    for (const [y0, y1, r0, r1, mat] of segs) {
      const h = y1 - y0;
      const m = new THREE.Mesh(new THREE.CylinderGeometry(r1, r0, h, 4), mat);
      m.position.y = y0 + h * 0.5;
      m.rotation.y = Math.PI * 0.25;
      grp.add(m);
    }
    this.group.add(grp);
  }

  /**
   * Populate the highway with our Blender-modeled GLB infrastructure assets:
   * Jet fans, highway cobra streetlamps, truss gantries + Japanese signboards,
   * Oi Container Terminal gantry cranes, and Yamate Tunnel emergency alcoves!
   */
  populateBlenderProps(props) {
    const { jetfan, streetlamp, gantry, crane, emergency } = props;

    // 1. Overhead Truss Gantries + Authentic Japanese Directional Signboards
    for (const def of SIGN_DEFS) {
      const f = this.spline.getFrameAt(def.s);
      const grp = new THREE.Group();
      grp.position.copy(f.position);
      const m4 = new THREE.Matrix4().makeBasis(f.right, f.up, f.tangent.clone().negate());
      grp.quaternion.setFromRotationMatrix(m4);

      // Inside tunnel, mount sign directly to ceiling; outdoors, mount on Blender truss gantry!
      if (f.tunnelFactor < 0.3 && gantry) {
        const gClone = gantry.clone();
        const scaleX = (f.halfWidth * 2 + 2.4) / 16.5;
        gClone.scale.set(scaleX, 1, 1);
        grp.add(gClone);
      }

      const signTex = createHighwaySignTexture(def);
      const signMat = new THREE.MeshStandardMaterial({
        map: signTex,
        emissiveMap: signTex,
        emissive: new THREE.Color(def.isVms ? 0xffffff : 0xd8f5e3),
        emissiveIntensity: def.isVms ? 1.85 : 0.48,
        roughness: 0.35,
      });
      const signW = def.isVms ? 6.8 : 7.8;
      const signH = def.isVms ? 2.1 : 2.45;
      const signMesh = new THREE.Mesh(new THREE.BoxGeometry(signW, signH, 0.18), signMat);
      signMesh.position.set(0, f.tunnelFactor < 0.3 ? 6.85 : 4.55, 0.55);
      grp.add(signMesh);

      this.group.add(grp);
    }

    // 2. Blender Highway Cobra Streetlamps along Bayshore (0..2980m) & Shibuya (7480..9760m)
    if (streetlamp) {
      for (let s = 40; s < this.spline.totalLength - 40; s += 44) {
        const f = this.spline.getFrameAt(s);
        if (f.tunnelFactor > 0.15) continue;
        const m4 = new THREE.Matrix4().makeBasis(f.right, f.up, f.tangent.clone().negate());
        for (const side of [-1, 1]) {
          // Alternate left/right on Bayshore, both sides on Shibuya for lush urban glow
          if (s < 3000 && ((Math.floor(s / 44) % 2 === 0) !== (side === 1))) continue;
          const lamp = streetlamp.clone();
          lamp.position
            .copy(f.position)
            .addScaledVector(f.right, side * (f.halfWidth + 0.55));
          lamp.quaternion.setFromRotationMatrix(m4);
          if (side < 0) lamp.rotateY(Math.PI);
          this.group.add(lamp);
        }
      }
    }

    // 3. Blender Yamate Tunnel Jet Ventilation Fans (mounted in twin ceiling pairs!)
    if (jetfan) {
      for (let s = 3220; s < 5980; s += 165) {
        const f = this.spline.getFrameAt(s);
        const m4 = new THREE.Matrix4().makeBasis(f.right, f.up, f.tangent.clone().negate());
        for (const offset of [-2.2, 2.2]) {
          const fan = jetfan.clone();
          fan.position
            .copy(f.position)
            .addScaledVector(f.right, offset)
            .addScaledVector(f.up, 4.75);
          fan.quaternion.setFromRotationMatrix(m4);
          this.group.add(fan);
        }
      }
    }

    // 4. Blender Emergency Phone Alcoves + High-Contrast Luminous Green 非常口 Signs inside Yamate Tunnel!
    const exitCanvas = document.createElement('canvas');
    exitCanvas.width = 512;
    exitCanvas.height = 192;
    const ectx = exitCanvas.getContext('2d');
    ectx.fillStyle = '#04783b';
    ectx.fillRect(0, 0, 512, 192);
    ectx.strokeStyle = '#d1fae5';
    ectx.lineWidth = 10;
    ectx.strokeRect(10, 10, 492, 172);
    ectx.fillStyle = '#ffffff';
    ectx.font = '800 76px "Noto Sans JP", sans-serif';
    ectx.textAlign = 'center';
    ectx.textBaseline = 'middle';
    ectx.fillText('非常口 EXIT', 256, 98);
    const exitTex = new THREE.CanvasTexture(exitCanvas);
    exitTex.colorSpace = THREE.SRGBColorSpace;
    const exitMat = new THREE.MeshBasicMaterial({
      map: exitTex,
      color: new THREE.Color(1.45, 1.85, 1.5), // subtle HDR glow for bloom!
    });
    const exitGeo = new THREE.PlaneGeometry(1.75, 0.66);

    if (emergency) {
      for (let s = 3180; s < 7320; s += 145) {
        const f = this.spline.getFrameAt(s);
        const m4 = new THREE.Matrix4().makeBasis(f.right, f.up, f.tangent.clone().negate());
        const box = emergency.clone();
        box.position
          .copy(f.position)
          .addScaledVector(f.right, -(f.halfWidth + 0.16));
        box.quaternion.setFromRotationMatrix(m4);
        this.group.add(box);

        // Luminous green 非常口 board facing inward toward drivers
        const sign = new THREE.Mesh(exitGeo, exitMat);
        sign.position
          .copy(f.position)
          .addScaledVector(f.right, -(f.halfWidth + 0.04))
          .addScaledVector(f.up, 2.55);
        const signBasis = new THREE.Matrix4().makeBasis(f.tangent.clone().negate(), f.up, f.right);
        sign.quaternion.setFromRotationMatrix(signBasis);
        this.group.add(sign);
      }
    }

    // 5. Iconic Oi Container Terminal Red-and-White Gantry Cranes along Tokyo Bayshore!
    if (crane) {
      for (let i = 0; i < 10; i++) {
        const s = 220 + i * 225;
        const f = this.spline.getFrameAt(s);
        const c = crane.clone();
        c.position
          .copy(f.position)
          .addScaledVector(f.right, 76 + (i % 2) * 14);
        c.position.y = 1.5;
        c.rotation.y = Math.atan2(-f.tangent.x, -f.tangent.z) + Math.PI;
        this.group.add(c);
      }
    }
  }

  /**
   * Update animated Tokyo Bay waves, time-of-day lighting, & blinking rooftop aviation beacons!
   */
  update(timeSec, lightingPreset) {
    if (this.waterUniforms) {
      this.waterUniforms.uTime.value = timeSec;
      if (lightingPreset) {
        this.waterUniforms.uSunDir.value.copy(lightingPreset.sunDir);
        this.waterUniforms.uSunColor.value.copy(lightingPreset.sunColor);
        this.waterUniforms.uSkyColor.value.copy(lightingPreset.midSkyColor);
        this.waterUniforms.uWaterDeep.value.copy(lightingPreset.waterDeep);
      }
    }
    if (this.buildingMat && lightingPreset) {
      this.buildingMat.emissiveIntensity = lightingPreset.buildingEmissive;
    }
    // Pulse rooftop red aviation obstruction beacons asynchronously (~0.8 Hz)
    if (this.beaconMats && this.beaconMats.length >= 2) {
      const p0 = 0.25 + 0.75 * Math.pow(0.5 + 0.5 * Math.sin(timeSec * 4.6), 3.0);
      const p1 = 0.25 + 0.75 * Math.pow(0.5 + 0.5 * Math.sin(timeSec * 4.6 + 2.1), 3.0);
      this.beaconMats[0].color.setRGB(2.8 * p0, 0.12 * p0, 0.08 * p0);
      this.beaconMats[1].color.setRGB(2.8 * p1, 0.12 * p1, 0.08 * p1);
    }
  }
}
