import * as THREE from 'three';

/**
 * Physically-Inspired Atmospheric Sky Dome, PMREM Environment Reflections,
 * Dynamic Tunnel Point-Light Pool, and Cinema Eye-Adaptation Exposure Controller.
 */

export const LIGHTING_PRESETS = {
  dusk: {
    id: 'dusk',
    labelJa: '黄昏',
    zenithColor: new THREE.Color(0x0b1630),
    midSkyColor: new THREE.Color(0x28365c),
    horizonColor: new THREE.Color(0xd96b38),
    sunColor: new THREE.Color(0xff9a52),
    sunDir: new THREE.Vector3(-0.55, 0.14, -0.82).normalize(),
    fogColor: new THREE.Color(0x2c2b3c),
    fogDensity: 0.00055,
    sunIntensity: 2.8,
    hemiSky: 0x627aa8,
    hemiGround: 0x262028,
    hemiIntensity: 1.05,
    exposureOutdoor: 1.08,
    exposureTunnel: 1.24,
    waterDeep: new THREE.Color(0x071324),
    buildingEmissive: 1.45,
    bloomStrength: 0.58,
  },
  day: {
    id: 'day',
    labelJa: '昼間',
    zenithColor: new THREE.Color(0x1f5fb8),
    midSkyColor: new THREE.Color(0x6da8e8),
    horizonColor: new THREE.Color(0xd7e7f5),
    sunColor: new THREE.Color(0xfff6e5),
    sunDir: new THREE.Vector3(-0.42, 0.72, -0.55).normalize(),
    fogColor: new THREE.Color(0xaec6de),
    fogDensity: 0.00038,
    sunIntensity: 3.6,
    hemiSky: 0xb6d6ff,
    hemiGround: 0x4b4e54,
    hemiIntensity: 1.25,
    exposureOutdoor: 0.92,
    exposureTunnel: 1.38,
    waterDeep: new THREE.Color(0x0b2a47),
    buildingEmissive: 0.12,
    bloomStrength: 0.28,
  },
  night: {
    id: 'night',
    labelJa: '深夜',
    zenithColor: new THREE.Color(0x02040a),
    midSkyColor: new THREE.Color(0x070d1d),
    horizonColor: new THREE.Color(0x1b233a),
    sunColor: new THREE.Color(0x6b88bd),
    sunDir: new THREE.Vector3(0.3, 0.45, -0.84).normalize(),
    fogColor: new THREE.Color(0x080c17),
    fogDensity: 0.00072,
    sunIntensity: 0.55,
    hemiSky: 0x1d2b48,
    hemiGround: 0x121015,
    hemiIntensity: 0.55,
    exposureOutdoor: 1.25,
    exposureTunnel: 1.28,
    waterDeep: new THREE.Color(0x02060e),
    buildingEmissive: 2.15,
    bloomStrength: 0.78,
  },
};

export class AtmosphereController {
  constructor(scene, renderer) {
    this.scene = scene;
    this.renderer = renderer;
    this.pmrem = new THREE.PMREMGenerator(renderer);
    this.pmrem.compileEquirectangularShader();

    this.currentPreset = LIGHTING_PRESETS.dusk;
    this.currentExposure = this.currentPreset.exposureOutdoor;

    // Main directional sunlight (follows player for crisp shadow frustum!)
    this.sunLight = new THREE.DirectionalLight(0xff9a52, 2.8);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(1024, 1024);
    this.sunLight.shadow.camera.near = 5;
    this.sunLight.shadow.camera.far = 180;
    const d = 42;
    this.sunLight.shadow.camera.left = -d;
    this.sunLight.shadow.camera.right = d;
    this.sunLight.shadow.camera.top = d;
    this.sunLight.shadow.camera.bottom = -d;
    this.sunLight.shadow.bias = -0.0005;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    // Hemisphere ambient fill
    this.hemiLight = new THREE.HemisphereLight(0x627aa8, 0x262028, 1.05);
    this.scene.add(this.hemiLight);

    // Dynamic pooled tunnel ceiling lights (4 moving lights that track nearby LED strips!)
    // Gives real moving specular reflections across the Alphard's clearcoat & asphalt inside Yamate Tunnel!
    this.tunnelLights = [];
    for (let i = 0; i < 4; i++) {
      const pl = new THREE.PointLight(0xffebd2, 0, 48, 1.6);
      this.scene.add(pl);
      this.tunnelLights.push(pl);
    }

    // Fog
    this.fog = new THREE.FogExp2(0x2c2b3c, 0.00055);
    this.scene.fog = this.fog;

    // Sky Dome
    this._buildSkyDome();
    this.applyPreset('dusk');
  }

  _buildSkyDome() {
    this.skyUniforms = {
      uZenith: { value: this.currentPreset.zenithColor.clone() },
      uMid: { value: this.currentPreset.midSkyColor.clone() },
      uHorizon: { value: this.currentPreset.horizonColor.clone() },
      uSunColor: { value: this.currentPreset.sunColor.clone() },
      uSunDir: { value: this.currentPreset.sunDir.clone() },
    };

    const skyGeo = new THREE.SphereGeometry(3600, 32, 20);
    const skyMat = new THREE.ShaderMaterial({
      uniforms: this.skyUniforms,
      side: THREE.BackSide,
      depthWrite: false,
      vertexShader: /* glsl */ `
        varying vec3 vDir;
        void main() {
          vDir = normalize(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uZenith;
        uniform vec3 uMid;
        uniform vec3 uHorizon;
        uniform vec3 uSunColor;
        uniform vec3 uSunDir;
        varying vec3 vDir;

        void main() {
          vec3 d = normalize(vDir);
          float h = clamp(d.y, 0.0, 1.0);
          vec3 col = mix(uHorizon, uMid, smoothstep(0.0, 0.24, h));
          col = mix(col, uZenith, smoothstep(0.18, 0.78, h));

          // Mie atmospheric sun halo & crisp solar disc
          float sunAmt = max(dot(d, normalize(uSunDir)), 0.0);
          col += uSunColor * pow(sunAmt, 12.0) * 0.42;
          col += uSunColor * pow(sunAmt, 180.0) * 1.65;
          col += vec3(1.0, 0.96, 0.88) * smoothstep(0.9985, 0.9996, sunAmt) * 2.5;

          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });

    this.skyMesh = new THREE.Mesh(skyGeo, skyMat);
    this.scene.add(this.skyMesh);
  }

  /**
   * Bakes an equirectangular sky environment texture through PMREM so metallic paint,
   * chrome grilles, and glass show hyper-real sky & horizon reflections!
   */
  _rebuildEnvMap() {
    const p = this.currentPreset;
    const envScene = new THREE.Scene();
    const sphere = new THREE.Mesh(
      new THREE.SphereGeometry(50, 24, 16),
      new THREE.ShaderMaterial({
        uniforms: {
          uZenith: { value: p.zenithColor },
          uMid: { value: p.midSkyColor },
          uHorizon: { value: p.horizonColor },
          uSunColor: { value: p.sunColor },
          uSunDir: { value: p.sunDir },
        },
        side: THREE.BackSide,
        vertexShader: `varying vec3 vD; void main(){ vD = normalize(position); gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }`,
        fragmentShader: `
          uniform vec3 uZenith, uMid, uHorizon, uSunColor, uSunDir;
          varying vec3 vD;
          void main(){
            vec3 d = normalize(vD);
            float h = clamp(d.y, 0.0, 1.0);
            vec3 c = mix(uHorizon, uMid, smoothstep(0.0, 0.26, h));
            c = mix(c, uZenith, smoothstep(0.2, 0.78, h));
            if (d.y < 0.0) c = mix(uHorizon * 0.45, vec3(0.04, 0.045, 0.06), smoothstep(0.0, -0.35, d.y));
            float s = max(dot(d, normalize(uSunDir)), 0.0);
            c += uSunColor * (pow(s, 14.0) * 0.65 + pow(s, 120.0) * 3.0);
            gl_FragColor = vec4(c, 1.0);
          }
        `,
      })
    );
    envScene.add(sphere);

    if (this.envRT) this.envRT.dispose();
    this.envRT = this.pmrem.fromScene(envScene, 0.02);
    this.scene.environment = this.envRT.texture;
    sphere.geometry.dispose();
    sphere.material.dispose();
  }

  applyPreset(key) {
    const p = LIGHTING_PRESETS[key] || LIGHTING_PRESETS.dusk;
    this.currentPreset = p;

    this.skyUniforms.uZenith.value.copy(p.zenithColor);
    this.skyUniforms.uMid.value.copy(p.midSkyColor);
    this.skyUniforms.uHorizon.value.copy(p.horizonColor);
    this.skyUniforms.uSunColor.value.copy(p.sunColor);
    this.skyUniforms.uSunDir.value.copy(p.sunDir);

    this.sunLight.color.copy(p.sunColor);
    this.hemiLight.color.setHex(p.hemiSky);
    this.hemiLight.groundColor.setHex(p.hemiGround);
    this.fog.color.copy(p.fogColor);
    this.fog.density = p.fogDensity;

    this._rebuildEnvMap();
    return p;
  }

  /**
   * Dynamically blends outdoor sky/sun lighting into subterranean Yamate Tunnel lighting,
   * moves the shadow frustum and 4 pooled tunnel ceiling lights with the Alphard,
   * and simulates smooth human/camera eye adaptation!
   */
  update(dt, physics, spline, bloomPass) {
    const p = this.currentPreset;
    const tFact = physics.roadFrame.tunnelFactor;
    const isSpiral = physics.roadFrame.isSpiral;

    // Keep sky dome centered on player
    this.skyMesh.position.copy(physics.position);

    // Keep shadow-casting sunlight centered on Alphard & fade smoothly inside tunnel
    this.sunLight.position.copy(physics.position).addScaledVector(p.sunDir, 85);
    this.sunLight.target.position.copy(physics.position);
    this.sunLight.intensity = p.sunIntensity * (1.0 - tFact * 0.94);

    // Ambient hemisphere shifts to warm/neutral tunnel bounce inside Yamate Tunnel
    this.hemiLight.intensity = THREE.MathUtils.lerp(p.hemiIntensity, 0.58, tFact);
    this.scene.environmentIntensity = THREE.MathUtils.lerp(1.0, 0.32, tFact);

    // Fog deepens slightly to dark concrete haze inside Yamate Tunnel
    const tunnelFogCol = new THREE.Color(isSpiral ? 0x1c140c : 0x121417);
    this.fog.color.lerpColors(p.fogColor, tunnelFogCol, tFact);
    this.fog.density = THREE.MathUtils.lerp(p.fogDensity, 0.0024, tFact);

    // Position 4 pooled ceiling PointLights along nearest tunnel strips!
    const lightSpacing = 26;
    const baseS = Math.round(physics.s / lightSpacing) * lightSpacing;
    const stripCol = isSpiral ? 0xffae52 : 0xfff0d8;

    for (let i = 0; i < this.tunnelLights.length; i++) {
      const targetS = baseS + (i - 1) * lightSpacing;
      const pl = this.tunnelLights[i];
      if (tFact > 0.02 && targetS >= 3045 && targetS <= 7445) {
        const f = spline.getFrameAt(targetS);
        pl.position.copy(f.position).addScaledVector(f.up, 4.95);
        pl.color.setHex(targetS >= 6050 ? 0xffaa44 : stripCol);
        pl.intensity = 34.0 * Math.min(1.0, tFact * 1.4);
      } else {
        pl.intensity = 0;
      }
    }

    // Cinema Auto-Exposure (Eye Adaptation) entering/exiting Yamate Tunnel!
    const targetExp = THREE.MathUtils.lerp(p.exposureOutdoor, p.exposureTunnel, tFact);
    this.currentExposure += (targetExp - this.currentExposure) * Math.min(1, dt * 1.8);
    this.renderer.toneMappingExposure = this.currentExposure;

    if (bloomPass) {
      const targetBloom = THREE.MathUtils.lerp(p.bloomStrength, 0.68, tFact);
      bloomPass.strength += (targetBloom - bloomPass.strength) * Math.min(1, dt * 3.0);
    }
  }
}
