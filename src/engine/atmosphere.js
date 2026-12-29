import * as THREE from 'three';

/**
 * Photorealistic Nighttime Shuto Expressway Atmosphere, Dual PMREM IBL (City/Streetlamp + Tunnel),
 * Deep Atmospheric FogExp2, Moving Specular Tunnel/Streetlamp Lights, & 0.6s Dashcam Auto-Exposure!
 */

export const LIGHTING_PRESETS = {
  night: {
    id: 'night',
    labelJa: '深夜',
    zenithColor: new THREE.Color(0x02040a),
    midSkyColor: new THREE.Color(0x071022),
    horizonColor: new THREE.Color(0x1b2236),
    sunColor: new THREE.Color(0x7c9ad1),
    sunDir: new THREE.Vector3(0.35, 0.42, -0.84).normalize(),
    fogColor: new THREE.Color(0x0a101e), // Deep Tokyo midnight navy haze
    fogDensity: 0.00105,
    sunIntensity: 0.62,
    hemiSky: 0x243454,
    hemiGround: 0x161210,
    hemiIntensity: 0.52,
    exposureOutdoor: 0.88,
    exposureTunnel: 0.92,
    waterDeep: new THREE.Color(0x030710),
    buildingEmissive: 1.85,
    bloomStrength: 0.39,
    exitFlash: 0.34,
    enterCrush: -0.28,
  },
  dusk: {
    id: 'dusk',
    labelJa: '黄昏',
    zenithColor: new THREE.Color(0x081228),
    midSkyColor: new THREE.Color(0x1e2c4d),
    horizonColor: new THREE.Color(0xb85930),
    sunColor: new THREE.Color(0xff944d),
    sunDir: new THREE.Vector3(-0.55, 0.13, -0.82).normalize(),
    fogColor: new THREE.Color(0x1b1926), // Deep twilight navy-amber haze
    fogDensity: 0.00088,
    sunIntensity: 2.35,
    hemiSky: 0x566c96,
    hemiGround: 0x221b1d,
    hemiIntensity: 0.88,
    exposureOutdoor: 0.88,
    exposureTunnel: 0.92,
    waterDeep: new THREE.Color(0x06101e),
    buildingEmissive: 1.35,
    bloomStrength: 0.40,
    exitFlash: 0.56,
    enterCrush: -0.36,
  },
  day: {
    id: 'day',
    labelJa: '昼間',
    zenithColor: new THREE.Color(0x1d58ad),
    midSkyColor: new THREE.Color(0x639edc),
    horizonColor: new THREE.Color(0xcce0f2),
    sunColor: new THREE.Color(0xfff5e4),
    sunDir: new THREE.Vector3(-0.42, 0.72, -0.55).normalize(),
    fogColor: new THREE.Color(0x9ab5cf),
    fogDensity: 0.00052,
    sunIntensity: 3.1,
    hemiSky: 0xacd0fa,
    hemiGround: 0x454950,
    hemiIntensity: 1.12,
    exposureOutdoor: 0.86,
    exposureTunnel: 0.94,
    waterDeep: new THREE.Color(0x0a2640),
    buildingEmissive: 0.08,
    bloomStrength: 0.25,
    exitFlash: 0.85,
    enterCrush: -0.45,
  },
};

export class AtmosphereController {
  constructor(scene, renderer) {
    this.scene = scene;
    this.renderer = renderer;
    this.pmrem = new THREE.PMREMGenerator(renderer);
    this.pmrem.compileEquirectangularShader();

    this.currentPreset = LIGHTING_PRESETS.night;
    this.currentExposure = this.currentPreset.exposureOutdoor;

    // 0.6-second Dashcam Auto-Exposure Adaptation State!
    this.prevTunnelFactor = 0;
    this.exposureImpulse = 0; // negative = sudden dark crush, positive = bright exit flash
    this.activeEnvIsTunnel = false;

    // Directional Sun / Moon light with crisp 1024 soft shadows
    this.sunLight = new THREE.DirectionalLight(0x7c9ad1, 0.62);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(1024, 1024);
    this.sunLight.shadow.camera.near = 5;
    this.sunLight.shadow.camera.far = 180;
    const d = 40;
    this.sunLight.shadow.camera.left = -d;
    this.sunLight.shadow.camera.right = d;
    this.sunLight.shadow.camera.top = d;
    this.sunLight.shadow.camera.bottom = -d;
    this.sunLight.shadow.bias = -0.0005;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    this.hemiLight = new THREE.HemisphereLight(0x243454, 0x161210, 0.52);
    this.scene.add(this.hemiLight);

    // 3 pooled overhead moving highway/tunnel PointLights (lightweight 60fps, illuminates full Ohashi curve ahead!):
    this.overheadLights = [];
    for (let i = 0; i < 3; i++) {
      const pl = new THREE.PointLight(0xffdca8, 0, 72, 1.35);
      pl.visible = false;
      this.scene.add(pl);
      this.overheadLights.push(pl);
    }

    this.fog = new THREE.FogExp2(0x0a101e, 0.00105);
    this.scene.fog = this.fog;

    this._buildSkyDome();
    this._buildTunnelEnvMap();
    this.applyPreset('night');
  }

  _buildSkyDome() {
    this.skyUniforms = {
      uZenith: { value: this.currentPreset.zenithColor.clone() },
      uMid: { value: this.currentPreset.midSkyColor.clone() },
      uHorizon: { value: this.currentPreset.horizonColor.clone() },
      uSunColor: { value: this.currentPreset.sunColor.clone() },
      uSunDir: { value: this.currentPreset.sunDir.clone() },
      uIsNight: { value: 1.0 },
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
        uniform float uIsNight;
        varying vec3 vDir;

        void main() {
          vec3 d = normalize(vDir);
          float h = clamp(d.y, 0.0, 1.0);
          vec3 col = mix(uHorizon, uMid, smoothstep(0.0, 0.24, h));
          col = mix(col, uZenith, smoothstep(0.18, 0.78, h));

          // Tokyo night city light-pollution amber-indigo horizon dome
          if (uIsNight > 0.5) {
            float cityGlow = exp(-h * 9.5) * 0.18;
            col += vec3(0.45, 0.34, 0.28) * cityGlow;
          } else {
            float sunAmt = max(dot(d, normalize(uSunDir)), 0.0);
            col += uSunColor * pow(sunAmt, 14.0) * 0.38;
            col += uSunColor * pow(sunAmt, 180.0) * 1.45;
            col += vec3(1.0, 0.96, 0.88) * smoothstep(0.9985, 0.9996, sunAmt) * 2.1;
          }

          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });

    this.skyMesh = new THREE.Mesh(skyGeo, skyMat);
    this.scene.add(this.skyMesh);
  }

  /**
   * Bakes a dedicated Yamate Tunnel IBL environment map with crisp overhead linear LED tubes
   * & tiled ceramic wall bounce so clearcoat paint & privacy glass reflect real tunnel light lines!
   */
  _buildTunnelEnvMap() {
    const envScene = new THREE.Scene();
    const sphere = new THREE.Mesh(
      new THREE.SphereGeometry(50, 32, 20),
      new THREE.ShaderMaterial({
        side: THREE.BackSide,
        vertexShader: `varying vec3 vD; void main(){ vD = normalize(position); gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }`,
        fragmentShader: /* glsl */ `
          varying vec3 vD;
          void main(){
            vec3 d = normalize(vD);
            vec3 c = vec3(0.04, 0.042, 0.048);
            // Lower ceramic tile wall reflection band
            float wallBand = smoothstep(-0.08, 0.06, d.y) * (1.0 - smoothstep(0.28, 0.44, d.y));
            c += vec3(0.22, 0.21, 0.19) * wallBand;
            // Twin overhead linear Yamate Tunnel LED light tubes running along Z!
            float stripX = exp(-pow((abs(d.x) - 0.36) / 0.075, 2.0));
            float stripY = smoothstep(0.42, 0.62, d.y) * (1.0 - smoothstep(0.84, 0.96, d.y));
            // Longitudinal segmented rhythm
            float pulse = 0.65 + 0.35 * sin(d.z * 26.0);
            c += vec3(3.4, 3.05, 2.55) * stripX * stripY * pulse;
            // Subtle warm amber shoulder reflection
            float curbGlow = exp(-pow((d.y + 0.04) / 0.06, 2.0)) * (1.0 - abs(d.z));
            c += vec3(0.45, 0.26, 0.08) * curbGlow;
            gl_FragColor = vec4(c, 1.0);
          }
        `,
      })
    );
    envScene.add(sphere);
    this.tunnelEnvRT = this.pmrem.fromScene(envScene, 0.02);
    sphere.geometry.dispose();
    sphere.material.dispose();
  }

  /**
   * Bakes an outdoor Tokyo Night/Dusk/Day PMREM environment map featuring authentic
   * overhead highway streetlamp specular hotspots & glowing Tokyo skyline horizon bands!
   */
  _rebuildOutdoorEnvMap() {
    const p = this.currentPreset;
    const isNight = p.id === 'night' ? 1.0 : p.id === 'dusk' ? 0.55 : 0.0;
    const envScene = new THREE.Scene();
    const sphere = new THREE.Mesh(
      new THREE.SphereGeometry(50, 32, 20),
      new THREE.ShaderMaterial({
        uniforms: {
          uZenith: { value: p.zenithColor },
          uMid: { value: p.midSkyColor },
          uHorizon: { value: p.horizonColor },
          uSunColor: { value: p.sunColor },
          uSunDir: { value: p.sunDir },
          uNightMix: { value: isNight },
        },
        side: THREE.BackSide,
        vertexShader: `varying vec3 vD; void main(){ vD = normalize(position); gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }`,
        fragmentShader: /* glsl */ `
          uniform vec3 uZenith, uMid, uHorizon, uSunColor, uSunDir;
          uniform float uNightMix;
          varying vec3 vD;
          void main(){
            vec3 d = normalize(vD);
            float h = clamp(d.y, 0.0, 1.0);
            vec3 c = mix(uHorizon, uMid, smoothstep(0.0, 0.26, h));
            c = mix(c, uZenith, smoothstep(0.2, 0.78, h));
            if (d.y < 0.0) c = mix(uHorizon * 0.35, vec3(0.02, 0.024, 0.032), smoothstep(0.0, -0.32, d.y));

            // Daytime/dusk sun reflection
            float s = max(dot(d, normalize(uSunDir)), 0.0);
            c += uSunColor * (pow(s, 16.0) * 0.45 + pow(s, 140.0) * 2.4) * (1.0 - uNightMix * 0.85);

            // Night & Dusk Tokyo Shuto streetlamp specular streaks + city skyline reflections on clearcoat!
            if (uNightMix > 0.05) {
              // Overhead highway LED/sodium streetlamp arcs along left & right highway edges
              float lampArc = exp(-pow((abs(d.x) - 0.48) / 0.11, 2.0)) * exp(-pow((d.y - 0.56) / 0.14, 2.0));
              float lampSpots = pow(max(0.0, sin(d.z * 18.0) * 0.5 + 0.5), 6.0);
              c += vec3(3.6, 2.85, 1.95) * lampArc * (0.25 + 1.45 * lampSpots) * uNightMix;

              // Glowing Tokyo city skyline belt along the horizon
              float cityBand = exp(-pow((d.y - 0.06) / 0.09, 2.0));
              float winSpark = 0.5 + 0.5 * sin(atan(d.x, d.z) * 44.0) * cos(d.y * 90.0);
              c += vec3(0.85, 0.68, 0.52) * cityBand * (0.28 + 0.45 * winSpark) * uNightMix;
            }
            gl_FragColor = vec4(c, 1.0);
          }
        `,
      })
    );
    envScene.add(sphere);

    if (this.outdoorEnvRT) this.outdoorEnvRT.dispose();
    this.outdoorEnvRT = this.pmrem.fromScene(envScene, 0.02);
    this.scene.environment = this.outdoorEnvRT.texture;
    this.activeEnvIsTunnel = false;
    sphere.geometry.dispose();
    sphere.material.dispose();
  }

  applyPreset(key) {
    const p = LIGHTING_PRESETS[key] || LIGHTING_PRESETS.night;
    this.currentPreset = p;

    this.skyUniforms.uZenith.value.copy(p.zenithColor);
    this.skyUniforms.uMid.value.copy(p.midSkyColor);
    this.skyUniforms.uHorizon.value.copy(p.horizonColor);
    this.skyUniforms.uSunColor.value.copy(p.sunColor);
    this.skyUniforms.uSunDir.value.copy(p.sunDir);
    this.skyUniforms.uIsNight.value = p.id === 'night' ? 1.0 : 0.0;

    this.sunLight.color.copy(p.sunColor);
    this.hemiLight.color.setHex(p.hemiSky);
    this.hemiLight.groundColor.setHex(p.hemiGround);
    this.fog.color.copy(p.fogColor);
    this.fog.density = p.fogDensity;

    this._rebuildOutdoorEnvMap();
    return p;
  }

  /**
   * Updates directional sun/moon, switches outdoor/tunnel IBL environment map,
   * glides 4 pooled overhead streetlamp/tunnel lights along the car's clearcoat,
   * and executes realistic ~0.6s dashcam Auto-Exposure adaptation on tunnel portals!
   */
  update(dt, physics, spline, bloomPass) {
    const p = this.currentPreset;
    const tFact = physics.roadFrame.tunnelFactor;
    const isSpiral = physics.roadFrame.isSpiral;

    this.skyMesh.position.copy(physics.position);

    // Swap between outdoor streetlamp IBL and Yamate Tunnel linear-strip IBL seamlessly
    const wantTunnelEnv = tFact > 0.52;
    if (wantTunnelEnv !== this.activeEnvIsTunnel) {
      this.activeEnvIsTunnel = wantTunnelEnv;
      this.scene.environment = wantTunnelEnv ? this.tunnelEnvRT.texture : this.outdoorEnvRT.texture;
    }

    // Directional sun/moon shadow frustum follows Alphard & fades inside tunnel
    this.sunLight.position.copy(physics.position).addScaledVector(p.sunDir, 85);
    this.sunLight.target.position.copy(physics.position);
    this.sunLight.intensity = p.sunIntensity * (1.0 - tFact * 0.96);

    // Ambient hemisphere & IBL intensity: warm concrete ambient bounce inside Yamate/Ohashi so curved walls NEVER turn pitch black!
    const tunnelSkyHex = isSpiral ? 0x9c6e3d : 0x7c7d82;
    const tunnelGndHex = isSpiral ? 0x3b2814 : 0x2a2c30;
    this.hemiLight.color.lerpColors(new THREE.Color(p.hemiSky), new THREE.Color(tunnelSkyHex), tFact);
    this.hemiLight.groundColor.lerpColors(new THREE.Color(p.hemiGround), new THREE.Color(tunnelGndHex), tFact);
    this.hemiLight.intensity = THREE.MathUtils.lerp(p.hemiIntensity, isSpiral ? 1.15 : 0.92, tFact);
    this.scene.environmentIntensity = THREE.MathUtils.lerp(
      p.id === 'night' ? 1.25 : 1.05,
      0.95,
      tFact
    );

    // Atmospheric FogExp2: keep tunnel depth readable so Ohashi spiral walls & chevrons stay crisp ahead!
    const tunnelFogCol = new THREE.Color(isSpiral ? 0x261a0e : 0x161920);
    this.fog.color.lerpColors(p.fogColor, tunnelFogCol, tFact);
    this.fog.density = THREE.MathUtils.lerp(p.fogDensity, isSpiral ? 0.0017 : 0.0019, tFact);

    // Pooled 3 moving overhead lights spanning directly overhead -> +32m -> +64m ahead!
    if (tFact > 0.25) {
      const spacing = 28;
      const baseS = Math.round(physics.s / spacing) * spacing;
      for (let i = 0; i < this.overheadLights.length; i++) {
        const targetS = baseS + i * spacing;
        const pl = this.overheadLights[i];
        if (targetS >= 3045 && targetS <= 7445) {
          const f = spline.getFrameAt(targetS);
          pl.position.copy(f.position).addScaledVector(f.up, 4.75);
          pl.color.setHex(targetS >= 6040 ? 0xffae4a : 0xfff0da);
          pl.intensity = (targetS >= 6040 ? 48.0 : 38.0) * Math.min(1.0, tFact * 1.4);
          pl.distance = 72;
          pl.visible = true;
        } else {
          pl.intensity = 0;
          pl.visible = false;
        }
      }
    } else if (p.id !== 'day') {
      const spacing = 44;
      const baseS = Math.round(physics.s / spacing) * spacing;
      const nightBoost = p.id === 'night' ? 1.0 : 0.65;
      for (let i = 0; i < this.overheadLights.length; i++) {
        const targetS = baseS + i * spacing;
        const pl = this.overheadLights[i];
        if (targetS >= 20 && targetS <= spline.totalLength - 20 && (targetS < 3010 || targetS > 7460)) {
          const f = spline.getFrameAt(targetS);
          pl.position.copy(f.position).addScaledVector(f.up, 9.2);
          pl.color.setHex(targetS > 7460 ? 0xffe4be : 0xffd59e);
          pl.intensity = 46.0 * nightBoost * (1.0 - tFact * 2.5);
          pl.distance = 62;
          pl.visible = pl.intensity > 0.5;
        } else {
          pl.intensity = 0;
          pl.visible = false;
        }
      }
    } else {
      for (const pl of this.overheadLights) {
        pl.intensity = 0;
        pl.visible = false;
      }
    }

    // --- True 0.6s Dashcam Auto-Exposure Adaptation at Tunnel Portals! ---
    const deltaT = tFact - this.prevTunnelFactor;
    if (deltaT > 0.04 && this.prevTunnelFactor < 0.5) {
      // Just entered Yamate Tunnel -> momentary dark crush before iris opens (~0.6s)!
      this.exposureImpulse = Math.min(this.exposureImpulse, p.enterCrush);
    } else if (deltaT < -0.04 && this.prevTunnelFactor > 0.5) {
      // Just exited Ohashi JCT portal -> momentary bright white-out flash before iris closes (~0.6s)!
      this.exposureImpulse = Math.max(this.exposureImpulse, p.exitFlash);
    }
    this.prevTunnelFactor = tFact;

    // Exponential decay with time constant ~0.28s -> ~90% adapted in ~0.6s!
    this.exposureImpulse *= Math.exp(-dt * 3.8);

    const baseExp = THREE.MathUtils.lerp(p.exposureOutdoor, p.exposureTunnel, tFact);
    this.currentExposure += (baseExp - this.currentExposure) * Math.min(1, dt * 3.6);
    this.renderer.toneMappingExposure = THREE.MathUtils.clamp(
      this.currentExposure + this.exposureImpulse,
      0.42,
      1.95
    );

    if (bloomPass) {
      const targetBloom = THREE.MathUtils.lerp(p.bloomStrength, 0.42, tFact);
      bloomPass.strength += (targetBloom - bloomPass.strength) * Math.min(1, dt * 3.0);
    }
  }
}
