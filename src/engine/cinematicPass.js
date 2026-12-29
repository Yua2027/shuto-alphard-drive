/**
 * Lightweight Cinematic & Dashcam Optical Post-Processing ShaderPass (< 0.2ms GPU):
 *  - Subtle optical vignette (peripheral light falloff)
 *  - Very fine animated film / CMOS sensor grain (authentic nighttime dashcam / GT7 look)
 *  - Driver Cockpit POV ONLY: subtle wide-angle lens Barrel Distortion + corner-only micro Chromatic Aberration!
 */

export const CinematicDashcamShader = {
  uniforms: {
    tDiffuse: { value: null },
    uTime: { value: 0.0 },
    uCockpitMix: { value: 0.0 }, // 0.0 = exterior, 1.0 = Driver Cockpit POV (wide-angle barrel + corner CA!)
    uVignette: { value: 0.34 },
    uGrain: { value: 0.022 },
  },

  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,

  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uTime;
    uniform float uCockpitMix;
    uniform float uVignette;
    uniform float uGrain;
    varying vec2 vUv;

    float hash12(vec2 p) {
      vec3 p3 = fract(vec3(p.xyx) * 0.1031);
      p3 += dot(p3, p3.yzx + 33.33);
      return fract((p3.x + p3.y) * p3.z);
    }

    vec2 barrelDistort(vec2 uv, float k) {
      vec2 centered = uv - 0.5;
      float r2 = dot(centered, centered);
      // Slight scale compensation so corners never reveal black edges!
      float scale = 1.0 / (1.0 + k * 0.42);
      return 0.5 + centered * (1.0 + k * r2) * scale;
    }

    void main() {
      // 1. Subtle wide-angle dashcam barrel distortion ONLY in Driver Cockpit POV
      float kBarrel = 0.075 * uCockpitMix;
      vec2 uv = kBarrel > 0.001 ? barrelDistort(vUv, kBarrel) : vUv;

      // 2. Micro corner-only chromatic aberration ONLY in Driver Cockpit POV
      vec2 fromCenter = uv - 0.5;
      float dist2 = dot(fromCenter, fromCenter);
      float caAmt = 0.0045 * dist2 * uCockpitMix;

      vec3 col;
      if (caAmt > 0.00005) {
        col.r = texture2D(tDiffuse, clamp(uv + fromCenter * caAmt, 0.001, 0.999)).r;
        col.g = texture2D(tDiffuse, clamp(uv, 0.001, 0.999)).g;
        col.b = texture2D(tDiffuse, clamp(uv - fromCenter * caAmt, 0.001, 0.999)).b;
      } else {
        col = texture2D(tDiffuse, clamp(uv, 0.001, 0.999)).rgb;
      }

      // 3. Natural camera lens vignette (slightly deeper in Cockpit POV dashcam mode)
      float vigStrength = uVignette + 0.10 * uCockpitMix;
      float vig = 1.0 - smoothstep(0.28, 0.95, length(fromCenter * vec2(1.18, 1.0))) * vigStrength;
      col *= vig;

      // 4. Very subtle animated CMOS / film grain (stronger whisper in deep shadows like real night video!)
      float n = hash12(vUv * 950.0 + fract(uTime * 17.3) * 100.0) - 0.5;
      float lum = dot(col, vec3(0.299, 0.587, 0.114));
      float shadowWeight = mix(1.25, 0.45, clamp(lum, 0.0, 1.0));
      col += n * uGrain * shadowWeight;

      gl_FragColor = vec4(max(col, vec3(0.0)), 1.0);
    }
  `,
};
