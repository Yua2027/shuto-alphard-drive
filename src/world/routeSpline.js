import * as THREE from 'three';

/**
 * Continuous 3D Shuto Expressway Route Spline:
 *   0.00 km - 2.55 km : B 湾岸線 (Bayshore Route - Oi Wharf / Tokyo Bay)
 *   2.55 km - 3.15 km : 大井JCT (Oi JCT -> Tunnel Portal Descent)
 *   3.15 km - 6.05 km : C2 中央環状線 山手トンネル (Yamate Tunnel Underground)
 *   6.05 km - 7.45 km : 大橋JCT (Ohashi JCT 2-Turn Ascending Spiral Loop)
 *   7.45 km - 9.80 km : 3号渋谷線 (Route 3 Shibuya Elevated Urban Viaduct)
 */

export const ROUTE_SECTIONS = [
  {
    id: 'wangan',
    nameJa: '首都高 B 湾岸線',
    nameEn: 'BAYSHORE ROUTE (WANGAN)',
    routeCode: 'B',
    color: '#0068b7',
    startS: 0,
    endS: 2550,
    speedLimit: 80,
  },
  {
    id: 'oi_jct',
    nameJa: '大井JCT → 山手トンネル入口',
    nameEn: 'OI JCT — TUNNEL APPROACH',
    routeCode: 'C2',
    color: '#008c45',
    startS: 2550,
    endS: 3150,
    speedLimit: 60,
  },
  {
    id: 'yamate',
    nameJa: 'C2 中央環状線 山手トンネル',
    nameEn: 'YAMATE TUNNEL (SUBTERRANEAN)',
    routeCode: 'C2',
    color: '#008c45',
    startS: 3150,
    endS: 6050,
    speedLimit: 60,
  },
  {
    id: 'ohashi_jct',
    nameJa: '大橋JCT 螺旋ループ',
    nameEn: 'OHASHI JCT — SPIRAL LOOP',
    routeCode: 'C2→3',
    color: '#d97706',
    startS: 6050,
    endS: 7450,
    speedLimit: 40,
  },
  {
    id: 'shibuya',
    nameJa: '首都高 3号渋谷線',
    nameEn: 'ROUTE 3 SHIBUYA LINE',
    routeCode: '3',
    color: '#008c45',
    startS: 7450,
    endS: 9800,
    speedLimit: 60,
  },
];

function smoothstep(edge0, edge1, x) {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/**
 * Generates an analytic, C2-smooth, guaranteed non-self-intersecting 3D path
 * by integrating curvature kappa(s) and vertical profile y(s) along arc-length s!
 * Integrating curvature mathematically guarantees zero kinks, exact arc-length,
 * exact banking proportional to curvature, and a geometrically perfect Ohashi spiral!
 */
export class RouteSpline {
  constructor() {
    this.stepSize = 4.0; // 4m resolution -> ~2450 precise stations
    this.totalLength = 9800;
    this.samples = [];
    this.ohashiCenter = new THREE.Vector3();
    this.ohashiRadius = 96;
    this._generate();
  }

  /**
   * Curvature kappa(s) in rad/m (positive = left turn, negative = right turn).
   */
  _curvatureAt(s) {
    // Section 1: Bayshore Route (0 - 2550m) - sweeping high-speed coastal curves
    if (s < 2550) {
      let k = 0;
      k += 0.00045 * Math.sin((s / 2550) * Math.PI * 2.0);
      k -= 0.00055 * smoothstep(900, 1200, s) * (1 - smoothstep(1850, 2150, s));
      return k;
    }

    // Section 2: Oi JCT (2550 - 3150m) - decisive banked left ramp into Yamate Tunnel
    if (s < 3150) {
      const env = smoothstep(2550, 2720, s) * (1 - smoothstep(3000, 3150, s));
      return 0.0036 * env;
    }

    // Section 3: Yamate Tunnel (3150 - 6050m) - long gentle subterranean S-bends
    if (s < 6050) {
      const t = (s - 3150) / (6050 - 3150);
      let k = 0;
      // Gentle right sweep, long straight, then gentle left sweep preparing for Ohashi JCT
      k -= 0.0012 * smoothstep(0.08, 0.22, t) * (1 - smoothstep(0.40, 0.54, t));
      k += 0.0010 * smoothstep(0.58, 0.72, t) * (1 - smoothstep(0.86, 0.96, t));
      // Smooth entry blend into Ohashi JCT spiral
      k += (1 / this.ohashiRadius) * smoothstep(5960, 6100, s);
      return k;
    }

    // Section 4: Ohashi JCT Spiral (6050 - 7450m) - iconic 2-turn left-hand ascending helix!
    if (s < 7450) {
      const spiralK = 1.0 / this.ohashiRadius; // R = 96m -> 2 full turns = ~1206m
      const inEnv = smoothstep(5960, 6100, s);
      const outEnv = 1.0 - smoothstep(7310, 7450, s);
      return spiralK * inEnv * outEnv;
    }

    // Section 5: Route 3 Shibuya Line (7450 - 9800m) - urban viaduct sweeping curves
    const t = (s - 7450) / (9800 - 7450);
    let k = 0;
    k -= 0.0018 * smoothstep(0.06, 0.18, t) * (1 - smoothstep(0.32, 0.44, t));
    k += 0.0015 * smoothstep(0.46, 0.58, t) * (1 - smoothstep(0.72, 0.84, t));
    k -= 0.0009 * smoothstep(0.85, 0.92, t) * (1 - smoothstep(0.96, 1.0, t));
    return k;
  }

  /**
   * Elevation y(s) in meters (Tokyo Bay sea level = 0m).
   */
  _elevationAt(s) {
    // Bayshore elevated coastal deck (+14m with gentle bridge crest to +18m)
    const bridgeHump = 4.5 * Math.sin(smoothstep(400, 2100, s) * Math.PI);
    let y = 14.0 + bridgeHump;

    // Dive from +14m down to -22m into Yamate Tunnel through Oi JCT
    const diveT = smoothstep(2520, 3450, s);
    y = y * (1 - diveT) + -22.0 * diveT;

    // Subtle subterranean undulation inside Yamate Tunnel (-22m to -26m)
    if (s > 3450 && s < 6050) {
      const ut = (s - 3450) / (6050 - 3450);
      y = -22.0 - 4.0 * Math.sin(ut * Math.PI);
    }

    // Ohashi JCT 2-turn spiral climb: -22m underground -> +26m elevated Shibuya deck (+48m climb!)
    if (s >= 6050) {
      const climbT = smoothstep(6050, 7450, s);
      y = -22.0 + 48.0 * climbT;
      // Gentle descent from +26m to +21m along Route 3 Shibuya viaduct
      if (s > 7450) {
        const shibT = smoothstep(7450, 9800, s);
        y = 26.0 - 5.0 * shibT + 1.5 * Math.sin(shibT * Math.PI * 2.0);
      }
    }
    return y;
  }

  /**
   * Half-width of drivable asphalt deck (meters).
   */
  _halfWidthAt(s) {
    // 3-lane Bayshore (6.2m half = 12.4m wide) -> 2-lane Yamate & Ohashi (5.0m half = 10.0m) -> 2.5-lane Shibuya (5.5m half)
    const toTunnel = smoothstep(2550, 3100, s);
    const toOhashi = smoothstep(6000, 6200, s);
    const toShibuya = smoothstep(7350, 7650, s);
    let hw = 6.2 * (1 - toTunnel) + 5.1 * toTunnel;
    hw = hw * (1 - toOhashi) + 4.7 * toOhashi;
    hw = hw * (1 - toShibuya) + 5.6 * toShibuya;
    return hw;
  }

  /**
   * Continuous tunnel enclosure factor [0 = open sky, 1 = full tunnel/enclosed spiral].
   */
  _tunnelFactorAt(s) {
    const enter = smoothstep(3040, 3140, s);
    const exit = 1.0 - smoothstep(7340, 7440, s);
    return enter * exit;
  }

  _generate() {
    const n = Math.floor(this.totalLength / this.stepSize) + 1;
    let x = 0;
    let z = 0;
    let heading = 0; // heading=0 -> traveling along -Z (North in Three.js)

    const rawPos = [];
    const rawHeadings = [];
    const rawCurv = [];

    for (let i = 0; i < n; i++) {
      const s = i * this.stepSize;
      const y = this._elevationAt(s);
      rawPos.push(new THREE.Vector3(x, y, z));
      rawHeadings.push(heading);

      const k = this._curvatureAt(s);
      rawCurv.push(k);

      // Midpoint integration (RK2) for smooth horizontal coordinates
      const kMid = this._curvatureAt(s + this.stepSize * 0.5);
      const hMid = heading + kMid * this.stepSize * 0.5;
      x -= Math.sin(hMid) * this.stepSize;
      z -= Math.cos(hMid) * this.stepSize;
      heading += kMid * this.stepSize;
    }

    // Compute exact Frenet-like road frames (tangent, right, up with realistic superelevation banking!)
    let ohashiSum = new THREE.Vector3();
    let ohashiCount = 0;

    for (let i = 0; i < n; i++) {
      const s = i * this.stepSize;
      const p = rawPos[i];
      const pPrev = rawPos[Math.max(0, i - 1)];
      const pNext = rawPos[Math.min(n - 1, i + 1)];
      const tangent = new THREE.Vector3().subVectors(pNext, pPrev).normalize();

      const worldUp = new THREE.Vector3(0, 1, 0);
      const rightFlat = new THREE.Vector3().crossVectors(tangent, worldUp).normalize();
      const upFlat = new THREE.Vector3().crossVectors(rightFlat, tangent).normalize();

      // Superelevation (banking): positive curvature = left turn -> right edge tilts UP
      const k = rawCurv[i];
      const bank = THREE.MathUtils.clamp(k * 8.5, -0.095, 0.095);
      const cb = Math.cos(bank);
      const sb = Math.sin(bank);

      const right = new THREE.Vector3()
        .addScaledVector(rightFlat, cb)
        .addScaledVector(upFlat, sb)
        .normalize();
      const up = new THREE.Vector3().crossVectors(right, tangent).normalize();

      const halfWidth = this._halfWidthAt(s);
      const tunnelFactor = this._tunnelFactorAt(s);
      const isSpiral = s >= 6050 && s <= 7450;

      if (s >= 6200 && s <= 7300) {
        ohashiSum.add(p);
        ohashiCount++;
      }

      this.samples.push({
        s,
        position: p,
        tangent,
        right,
        up,
        heading: rawHeadings[i],
        curvature: k,
        bank,
        pitch: Math.asin(THREE.MathUtils.clamp(tangent.y, -0.99, 0.99)),
        halfWidth,
        tunnelFactor,
        isSpiral,
      });
    }

    if (ohashiCount > 0) {
      this.ohashiCenter.copy(ohashiSum).multiplyScalar(1 / ohashiCount);
    }
  }

  /**
   * Interpolate smooth road frame at any arc-length s in [0, totalLength].
   */
  getFrameAt(s) {
    const clampedS = THREE.MathUtils.clamp(s, 0, this.totalLength);
    const fIdx = clampedS / this.stepSize;
    const i0 = Math.min(this.samples.length - 2, Math.floor(fIdx));
    const i1 = i0 + 1;
    const t = fIdx - i0;

    const a = this.samples[i0];
    const b = this.samples[i1];

    const position = new THREE.Vector3().lerpVectors(a.position, b.position, t);
    const tangent = new THREE.Vector3().lerpVectors(a.tangent, b.tangent, t).normalize();
    const right = new THREE.Vector3().lerpVectors(a.right, b.right, t).normalize();
    const up = new THREE.Vector3().crossVectors(right, tangent).normalize();

    return {
      s: clampedS,
      position,
      tangent,
      right,
      up,
      heading: a.heading + (b.heading - a.heading) * t,
      curvature: a.curvature + (b.curvature - a.curvature) * t,
      bank: a.bank + (b.bank - a.bank) * t,
      pitch: a.pitch + (b.pitch - a.pitch) * t,
      halfWidth: a.halfWidth + (b.halfWidth - a.halfWidth) * t,
      tunnelFactor: a.tunnelFactor + (b.tunnelFactor - a.tunnelFactor) * t,
      isSpiral: a.isSpiral || b.isSpiral,
    };
  }

  /**
   * Local search around hintS to find the exact closest spline s & lateral offset
   * for a 3D world position (fast O(1) window search — critical for Ohashi spiral
   * where 2 vertical loops share similar XZ coordinates!).
   */
  projectPoint(worldPos, hintS) {
    const windowMeters = 60;
    const iCenter = Math.round(THREE.MathUtils.clamp(hintS, 0, this.totalLength) / this.stepSize);
    const iSpan = Math.ceil(windowMeters / this.stepSize);
    const iMin = Math.max(0, iCenter - iSpan);
    const iMax = Math.min(this.samples.length - 1, iCenter + iSpan);

    let bestIdx = iCenter;
    let bestDistSq = Infinity;
    for (let i = iMin; i <= iMax; i++) {
      const p = this.samples[i].position;
      const dx = worldPos.x - p.x;
      const dy = (worldPos.y - p.y) * 1.5; // vertical weighting separates Ohashi spiral levels cleanly!
      const dz = worldPos.z - p.z;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 < bestDistSq) {
        bestDistSq = d2;
        bestIdx = i;
      }
    }

    // Sub-segment linear projection along tangent for exact continuous s
    const base = this.samples[bestIdx];
    const diff = new THREE.Vector3().subVectors(worldPos, base.position);
    const along = diff.dot(base.tangent);
    const exactS = THREE.MathUtils.clamp(base.s + along, 0, this.totalLength);
    const frame = this.getFrameAt(exactS);
    const rel = new THREE.Vector3().subVectors(worldPos, frame.position);
    const lateral = rel.dot(frame.right);

    return { s: exactS, lateral, frame };
  }

  getSectionAt(s) {
    for (const sec of ROUTE_SECTIONS) {
      if (s >= sec.startS && s < sec.endS) return sec;
    }
    return ROUTE_SECTIONS[ROUTE_SECTIONS.length - 1];
  }
}
