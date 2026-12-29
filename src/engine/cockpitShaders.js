import * as THREE from 'three';

/**
 * Lightweight Real-Time Cockpit Optical Shaders & Night-Mode Displays (Zero Multi-Pass Overhead!):
 *  - Procedural Nighttime Bokeh Mirror Shader (side mirrors & inner digital rearview mirror)
 *  - Subtle Windshield Glare, Wiper Micro-Streaks & Dashboard Reflection Shader
 *  - Subdued Night-Mode 14-inch Shuto Navigation & 12.3-inch TFT Instrument Cluster Canvas Textures
 */

export function createBokehMirrorMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uDistance: { value: 0 },
      uSpeed: { value: 18 },
      uTunnel: { value: 0 },
      uSpiral: { value: 0 },
      uNightMix: { value: 1.0 },
      uTailgateFlash: { value: 0.0 },
    },
    side: THREE.DoubleSide,
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uDistance;
      uniform float uSpeed;
      uniform float uTunnel;
      uniform float uSpiral;
      uniform float uNightMix;
      uniform float uTailgateFlash;
      varying vec2 vUv;

      float bokehOrb(vec2 uv, vec2 center, float radius) {
        float d = length(uv - center);
        return exp(-(d * d) / (radius * radius * 0.42));
      }

      void main() {
        vec2 uv = vUv;
        // Anti-glare darkened automotive night mirror base
        vec3 skyTop = mix(vec3(0.06, 0.11, 0.20), vec3(0.012, 0.018, 0.036), uNightMix);
        vec3 horizon = mix(vec3(0.14, 0.18, 0.24), vec3(0.036, 0.034, 0.055), uNightMix);
        vec3 roadBot = vec3(0.012, 0.014, 0.018);

        skyTop = mix(skyTop, vec3(0.018, 0.020, 0.024), uTunnel);
        horizon = mix(horizon, vec3(0.042, 0.040, 0.038), uTunnel);

        float horizY = 0.48;
        vec3 col = uv.y > horizY
          ? mix(horizon, skyTop, smoothstep(horizY, 1.0, uv.y))
          : mix(horizon * 0.65, roadBot, smoothstep(horizY, 0.0, uv.y));

        // Streaming overhead streetlamps / Yamate Tunnel lights receding in mirror perspective!
        float spacing = mix(44.0, 14.0, uTunnel);
        vec3 lampColor = uTunnel > 0.4
          ? (uSpiral > 0.5 ? vec3(0.95, 0.55, 0.18) : vec3(0.82, 0.78, 0.70))
          : vec3(0.95, 0.65, 0.32);

        for (int i = 0; i < 3; i++) {
          float phase = fract(uDistance / spacing + float(i) * 0.333);
          float persp = pow(phase, 1.85);
          float ly = mix(0.52, 0.94, persp);
          float spread = mix(0.05, 0.39, persp);
          float rad = mix(0.022, 0.072, persp);
          float fade = smoothstep(0.0, 0.16, phase) * smoothstep(1.0, 0.80, phase);

          float orbL = bokehOrb(uv, vec2(0.5 - spread, ly), rad);
          float orbR = bokehOrb(uv, vec2(0.5 + spread, ly), rad);
          col += lampColor * (orbL + orbR) * fade * (0.30 + 0.35 * uNightMix);
        }

        // Trailing vehicle soft twin bokeh headlights + dazzling close high-beam パッシング flash!
        float carPhase = 0.5 + 0.5 * sin(uTime * 0.45);
        float carX = mix(0.44 + 0.05 * sin(uTime * 0.28), 0.50, uTailgateFlash);
        float carY = mix(0.45 - carPhase * 0.04, 0.38, uTailgateFlash);
        float carSpread = mix(0.042 + carPhase * 0.025, 0.145, uTailgateFlash);
        float carRad = mix(0.036 + carPhase * 0.018, 0.14, uTailgateFlash);
        float hl = bokehOrb(uv, vec2(carX - carSpread, carY), carRad)
                 + bokehOrb(uv, vec2(carX + carSpread, carY), carRad);
        col += vec3(0.88, 0.92, 1.0) * hl * (0.28 + 0.26 * uNightMix + uTailgateFlash * 2.1);

        // Subtle mirror glass edge bevel darkening
        float edge = smoothstep(0.0, 0.08, uv.x) * smoothstep(1.0, 0.92, uv.x)
                   * smoothstep(0.0, 0.10, uv.y) * smoothstep(1.0, 0.90, uv.y);
        col *= 0.65 + 0.35 * edge;

        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
}

export function createWindshieldOpticalMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: {
      uLampGlare: { value: 0.0 },
      uGlareColor: { value: new THREE.Color(1.0, 0.82, 0.58) },
      uGlarePos: { value: new THREE.Vector2(0.5, 0.72) },
      uCockpitActive: { value: 0.0 },
      uCrackIntensity: { value: 0.0 },
    },
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.NormalBlending,
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vNormal;
      varying vec3 vViewDir;
      void main() {
        vUv = uv;
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        vNormal = normalize(normalMatrix * normal);
        vViewDir = normalize(-mvPos.xyz);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uLampGlare;
      uniform vec3 uGlareColor;
      uniform vec2 uGlarePos;
      uniform float uCockpitActive;
      uniform float uCrackIntensity;
      varying vec2 vUv;
      varying vec3 vNormal;
      varying vec3 vViewDir;

      void main() {
        // Exterior chase view: crisp dark-tinted reflective glass; Cockpit POV: ultra-clear with dashcam optics!
        float fresnel = pow(1.0 - abs(dot(normalize(vNormal), normalize(vViewDir))), 3.0);

        // Subtle concentric wiper-arc micro-streaks (visible only when strong light hits windshield!)
        vec2 pivot = vec2(0.72, -0.22);
        float r = length(vUv - pivot);
        float wiperArcs = pow(0.5 + 0.5 * sin(r * 210.0), 4.0) * 0.55 + 0.45;

        // Passing streetlamp / tunnel light diffuse glare bloom across windshield dust & streaks
        float dGlare = length((vUv - uGlarePos) * vec2(1.0, 1.35));
        float glare = exp(-dGlare * dGlare * 7.5) * uLampGlare * wiperArcs;

        // Faint warm reflection of dashboard upper leather near bottom of glass
        float dashRefl = smoothstep(0.32, 0.0, vUv.y) * (0.045 + 0.085 * uLampGlare);

        // Speed-dependent laminated windshield spiderweb crack pattern!
        float crackMask = 0.0;
        if (uCrackIntensity > 0.02) {
          vec2 c1 = vUv - vec2(0.34, 0.48);
          float r1 = length(c1 * vec2(1.15, 1.0));
          float ang1 = atan(c1.y, c1.x);
          float radCracks = smoothstep(0.92, 0.99, abs(sin(ang1 * 13.0 + sin(r1 * 28.0) * 0.55)))
                          * smoothstep(0.58 * uCrackIntensity + 0.06, 0.02, r1);
          float ringCracks = smoothstep(0.93, 0.99, abs(sin(r1 * 48.0 + sin(ang1 * 7.0) * 0.6)))
                           * smoothstep(0.42 * uCrackIntensity + 0.03, 0.02, r1);
          float coreShatter = smoothstep(0.055 * uCrackIntensity + 0.015, 0.0, r1) * 0.75;

          // Secondary passenger-side crack at higher severity
          vec2 c2 = vUv - vec2(0.72, 0.42);
          float r2 = length(c2 * vec2(1.2, 1.0));
          float ang2 = atan(c2.y, c2.x);
          float rad2 = smoothstep(0.93, 0.99, abs(sin(ang2 * 11.0 + cos(r2 * 24.0) * 0.5)))
                     * smoothstep(0.45 * max(0.0, uCrackIntensity - 0.3), 0.02, r2);
          crackMask = clamp((radCracks + ringCracks * 0.85 + coreShatter + rad2) * uCrackIntensity, 0.0, 1.0);
        }

        vec3 glassTint = vec3(0.05, 0.08, 0.12);
        vec3 crackCol = vec3(0.86, 0.92, 0.98) + uGlareColor * (0.35 + uLampGlare * 0.4);
        vec3 col = glassTint + uGlareColor * (glare * 0.38) + vec3(0.16, 0.14, 0.13) * dashRefl;
        col = mix(col, crackCol, crackMask * 0.88);

        float cockpitAlpha = clamp(0.025 + fresnel * 0.06 + glare * 0.24 + dashRefl * 0.55 + crackMask * 0.68, 0.02, 0.82);
        float exteriorAlpha = clamp(0.16 + fresnel * 0.42 + crackMask * 0.58, 0.14, 0.86);
        float alpha = mix(exteriorAlpha, cockpitAlpha, uCockpitActive);

        gl_FragColor = vec4(col, alpha);
      }
    `,
  });
}

/**
 * Generates a realistic subdued Night-Mode 14-inch Toyota Alphard Navigation screen texture.
 */
export function createNightNaviTexture() {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 300;
  const ctx = c.getContext('2d');

  // Deep matte nighttime navigation background
  ctx.fillStyle = '#070c16';
  ctx.fillRect(0, 0, 512, 300);

  // Subtle Tokyo road grid lines
  ctx.strokeStyle = 'rgba(71, 85, 105, 0.26)';
  ctx.lineWidth = 2;
  for (let i = 0; i < 12; i++) {
    ctx.beginPath();
    ctx.moveTo(i * 46, 0);
    ctx.lineTo(i * 46 + 24, 300);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, i * 28);
    ctx.lineTo(512, i * 28 - 16);
    ctx.stroke();
  }

  // Tokyo Bay dark water region on right
  ctx.fillStyle = 'rgba(12, 28, 52, 0.65)';
  ctx.fillRect(310, 0, 202, 300);

  // Shuto Expressway highlighted blue-cyan navigation route line
  ctx.strokeStyle = '#38bdf8';
  ctx.lineWidth = 7;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(275, 290);
  ctx.bezierCurveTo(280, 210, 250, 175, 205, 130);
  ctx.bezierCurveTo(165, 90, 225, 48, 255, 12);
  ctx.stroke();

  // Current vehicle arrow marker
  ctx.fillStyle = '#f8fafc';
  ctx.beginPath();
  ctx.moveTo(255, 204);
  ctx.lineTo(266, 224);
  ctx.lineTo(255, 219);
  ctx.lineTo(244, 224);
  ctx.closePath();
  ctx.fill();

  // Subdued Night-Mode Japanese header bar
  ctx.fillStyle = 'rgba(2, 6, 14, 0.85)';
  ctx.fillRect(0, 0, 512, 44);
  ctx.fillStyle = '#059669';
  ctx.fillRect(14, 9, 44, 26);
  ctx.fillStyle = '#e2e8f0';
  ctx.font = '700 16px sans-serif';
  ctx.fillText('C2', 24, 28);
  ctx.fillStyle = '#cbd5e1';
  ctx.font = '600 17px "Noto Sans JP", sans-serif';
  ctx.fillText('山手トンネル ・ 渋谷線方面', 72, 28);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Generates a realistic subdued Night-Mode 12.3-inch Alphard TFT Digital Cluster texture.
 */
export function createNightClusterTexture() {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 192;
  const ctx = c.getContext('2d');

  ctx.fillStyle = '#04070d';
  ctx.fillRect(0, 0, 512, 192);

  // Twin subtle ice-blue instrument rings (Left: Tachometer, Right: Speedometer)
  for (const cx of [118, 394]) {
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.35)';
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.arc(cx, 100, 66, Math.PI * 0.78, Math.PI * 2.22);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(226, 232, 240, 0.55)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(cx, 100, 56, Math.PI * 0.78, Math.PI * 1.45);
    ctx.stroke();
  }

  // Center MID lane-assist graphic
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.45)';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(222, 165);
  ctx.lineTo(240, 46);
  ctx.moveTo(290, 165);
  ctx.lineTo(272, 46);
  ctx.stroke();

  ctx.fillStyle = '#94a3b8';
  ctx.font = '700 22px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('D', 256, 152);
  ctx.fillStyle = '#e2e8f0';
  ctx.font = '700 32px sans-serif';
  ctx.fillText('80', 394, 110);
  ctx.font = '600 13px sans-serif';
  ctx.fillStyle = '#64748b';
  ctx.fillText('km/h', 394, 130);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
