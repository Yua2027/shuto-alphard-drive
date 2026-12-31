import { ROUTE_SECTIONS } from '../world/routeSpline.js';

/**
 * Luxury Toyota Alphard 12.3-inch Digital Cockpit HUD & Route Telemetry Controller
 * Renders live speed, SVG tachometer arc, gear, turbo boost, route navigation,
 * live 2D spline minimap, and optional 4-wheel suspension load / G-force telemetry!
 */

const LANDMARKS = [
  { s: 2550, nameJa: '大井JCT' },
  { s: 3080, nameJa: '山手トンネル入口' },
  { s: 6050, nameJa: '大橋JCT 螺旋ループ' },
  { s: 7450, nameJa: '3号渋谷線 合流' },
  { s: 9650, nameJa: '渋谷 ゴール' },
];

export class HudController {
  constructor(spline) {
    this.spline = spline;

    // Cache DOM refs
    this.elSpeed = document.getElementById('hud-speed');
    this.elGear = document.getElementById('hud-gear');
    this.elRpmArc = document.getElementById('hud-rpm-arc');
    this.elRpmText = document.getElementById('hud-rpm-text');
    this.elBoostFill = document.getElementById('hud-boost-fill');
    this.elSpeedLimit = document.getElementById('hud-speed-limit');
    this.elModeBadge = document.getElementById('hud-drive-mode');

    this.elRouteShield = document.getElementById('nav-shield');
    this.elSectionJa = document.getElementById('nav-section-ja');
    this.elSectionEn = document.getElementById('nav-section-en');
    this.elNextLandmark = document.getElementById('nav-next-landmark');
    this.elProgressFill = document.getElementById('nav-progress-fill');
    this.elDistTotal = document.getElementById('nav-dist-total');

    this.elTurnL = document.getElementById('ind-turn-l');
    this.elTurnR = document.getElementById('ind-turn-r');
    this.elIndLta = document.getElementById('ind-lta');
    this.elIndLights = document.getElementById('ind-lights');
    this.elIndAbs = document.getElementById('ind-abs');
    this.elIndVsc = document.getElementById('ind-vsc');
    this.elAggAlert = document.getElementById('aggressor-alert');

    // Telemetry drawer elements
    this.elTelem = document.getElementById('telemetry-panel');
    this.elGdot = document.getElementById('gforce-dot');
    this.elGtext = document.getElementById('gforce-text');
    this.elRollPitch = document.getElementById('roll-pitch-text');
    this.elLoadFL = document.getElementById('load-fl');
    this.elLoadFR = document.getElementById('load-fr');
    this.elLoadRL = document.getElementById('load-rl');
    this.elLoadRR = document.getElementById('load-rr');

    // Section toast banner
    this.elToast = document.getElementById('section-toast');
    this.elToastTitle = document.getElementById('toast-title');
    this.elToastSub = document.getElementById('toast-sub');
    this.lastSectionId = null;
    this.toastTimer = 0;

    // Minimap canvas
    this.mapCanvas = document.getElementById('minimap-canvas');
    this.mapCtx = this.mapCanvas ? this.mapCanvas.getContext('2d') : null;

    // Finish overlay
    this.elFinish = document.getElementById('finish-overlay');
    this.elFinishStats = document.getElementById('finish-stats');
    this.finishShown = false;

    // Drive session telemetry stats
    this.driveTime = 0;
    this.maxSpeedKmh = 0;
    this.maxLatG = 0;
  }

  resetStats() {
    this.driveTime = 0;
    this.maxSpeedKmh = 0;
    this.maxLatG = 0;
    this.finishShown = false;
    if (this.elFinish) this.elFinish.classList.add('hidden');
  }

  toggleTelemetry() {
    if (this.elTelem) {
      this.elTelem.classList.toggle('hidden');
    }
  }

  showSectionToast(sec) {
    if (!this.elToast) return;
    this.elToastTitle.textContent = sec.nameJa;
    this.elToastSub.textContent = sec.nameEn;
    this.elToast.classList.add('visible');
    this.toastTimer = 3.8;
  }

  update(dt, physics, timeSec, drivingStarted, autoSteer = false, traffic = null, sirenActive = false) {
    if (drivingStarted && !this.finishShown) {
      this.driveTime += dt;
      if (physics.speedKmh > this.maxSpeedKmh) this.maxSpeedKmh = physics.speedKmh;
      const latG = Math.abs(physics.accelLat) / 9.81;
      if (latG > this.maxLatG) this.maxLatG = latG;
    }

    // 1. Speed, Gear, RPM Arc, Turbo Boost
    if (this.elSpeed) {
      this.elSpeed.textContent = Math.round(physics.speedKmh).toString();
    }
    if (this.elGear) {
      if (physics.gear === -1) this.elGear.textContent = 'R';
      else if (physics.gear === 0) this.elGear.textContent = 'N';
      else this.elGear.textContent = `${physics.manualMode ? 'M' : 'D'}${physics.gear}`;
    }
    if (this.elRpmArc) {
      const rpmNorm = Math.max(0, Math.min(1, physics.rpm / 6800));
      const arcLen = 251.2;
      this.elRpmArc.style.strokeDashoffset = (arcLen * (1 - rpmNorm)).toFixed(1);
      this.elRpmArc.style.stroke = physics.rpm > 5600 ? '#ef4444' : '#38bdf8';
    }
    if (this.elRpmText) {
      this.elRpmText.textContent = `${(physics.rpm / 1000).toFixed(1)}k`;
    }
    if (this.elBoostFill) {
      this.elBoostFill.style.width = `${Math.round((physics.overboostActive ? 1.0 : physics.boost) * 100)}%`;
      this.elBoostFill.classList.toggle('overboost', physics.overboostActive);
    }
    if (this.elModeBadge) {
      if (physics.overboostActive) {
        this.elModeBadge.textContent = 'JET BOOST';
        this.elModeBadge.dataset.mode = 'BOOST';
      } else {
        this.elModeBadge.textContent = physics.driveMode;
        this.elModeBadge.dataset.mode = physics.driveMode;
      }
    }

    // 2. Section & Navigation Strip
    const sec = this.spline.getSectionAt(physics.s);
    if (sec.id !== this.lastSectionId) {
      this.lastSectionId = sec.id;
      if (drivingStarted) this.showSectionToast(sec);
    }
    if (this.toastTimer > 0) {
      this.toastTimer -= dt;
      if (this.toastTimer <= 0 && this.elToast) {
        this.elToast.classList.remove('visible');
      }
    }

    if (this.elRouteShield) {
      this.elRouteShield.textContent = sec.routeCode;
      this.elRouteShield.style.background = sec.color;
    }
    if (this.elSectionJa) this.elSectionJa.textContent = sec.nameJa;
    if (this.elSectionEn) this.elSectionEn.textContent = sec.nameEn;
    if (this.elSpeedLimit) this.elSpeedLimit.textContent = sec.speedLimit.toString();

    const nextLm = LANDMARKS.find((l) => l.s > physics.s + 20);
    if (this.elNextLandmark) {
      if (nextLm) {
        const rem = nextLm.s - physics.s;
        const distTxt = rem >= 1000 ? `${(rem / 1000).toFixed(2)} km` : `${Math.round(rem)} m`;
        this.elNextLandmark.textContent = `${nextLm.nameJa} まで ${distTxt}`;
      } else {
        this.elNextLandmark.textContent = '渋谷エリア到達';
      }
    }
    const pct = Math.min(100, (physics.s / this.spline.totalLength) * 100);
    if (this.elProgressFill) this.elProgressFill.style.width = `${pct.toFixed(1)}%`;
    if (this.elDistTotal) {
      this.elDistTotal.textContent = `${(physics.s / 1000).toFixed(2)} / ${(this.spline.totalLength / 1000).toFixed(1)} km`;
    }

    // 3. Dashboard Warning, LTA Auto-Steer, & Aggressive Vehicle / Retaliation Alert Banner
    const blinkOn = Math.floor(timeSec / 0.38) % 2 === 0;
    if (this.elTurnL) {
      this.elTurnL.classList.toggle('active', (physics.blinker === -1 || physics.blinker === 2) && blinkOn);
    }
    if (this.elTurnR) {
      this.elTurnR.classList.toggle('active', (physics.blinker === 1 || physics.blinker === 2) && blinkOn);
    }
    if (this.elIndLta) {
      this.elIndLta.classList.toggle('active', autoSteer);
    }
    if (this.elIndLights) {
      this.elIndLights.classList.toggle('active', physics.headlightsOn || physics.roadFrame.tunnelFactor > 0.25);
    }
    if (this.elIndAbs) {
      this.elIndAbs.classList.toggle('warn', physics.absActive);
    }
    if (this.elIndVsc) {
      this.elIndVsc.classList.toggle('warn', physics.vscActive || !physics.vscEnabled);
      this.elIndVsc.textContent = physics.vscEnabled ? 'VSC' : 'VSC OFF';
    }
    if (this.elAggAlert) {
      const alertType = drivingStarted && traffic ? traffic.activeAlert : null;
      this.elAggAlert.classList.remove('alert-success', 'alert-retaliate', 'alert-siren');
      if (alertType === 'retaliated_fall') {
        this.elAggAlert.textContent = '💥 報復成功！煽り車がハンドルミスで高架から転落！';
        this.elAggAlert.classList.add('alert-success');
        this.elAggAlert.classList.remove('hidden');
      } else if (alertType === 'retaliated_tunnel') {
        this.elAggAlert.textContent = '💥 報復成功！煽り車がトンネル内で蛇行して大破！';
        this.elAggAlert.classList.add('alert-success');
        this.elAggAlert.classList.remove('hidden');
      } else if (alertType === 'retaliating') {
        const prog = Math.round((traffic.retaliationProgress || 0) * 100);
        this.elAggAlert.textContent = autoSteer
          ? `🔥 自動報復中：煽り車両をパッシング追尾 (${prog}%)`
          : `🔥 煽り返し・報復中！ (${prog}%)`;
        this.elAggAlert.classList.add('alert-retaliate');
        this.elAggAlert.classList.remove('hidden');
      } else if (sirenActive && drivingStarted) {
        this.elAggAlert.textContent = '🚨 緊急走行中・サイレン吹鳴（周辺車両が自動で退避）';
        this.elAggAlert.classList.add('alert-siren');
        this.elAggAlert.classList.remove('hidden');
      } else if (alertType === 'rear') {
        this.elAggAlert.textContent = '⚠ 後方車両 急接近・パッシング';
        this.elAggAlert.classList.remove('hidden');
      } else if (alertType === 'front') {
        this.elAggAlert.textContent = '⚠ 前方車両 急割込み・ブレーキ注意';
        this.elAggAlert.classList.remove('hidden');
      } else {
        this.elAggAlert.classList.add('hidden');
      }
    }

    // Dynamic Vehicle Damage & Quick Repair button in toolbar
    if (!this.elBtnRepair) this.elBtnRepair = document.getElementById('btn-repair');
    if (this.elBtnRepair && physics.damage) {
      const dmgPct = Math.round(physics.damage.total * 100);
      if (dmgPct >= 3) {
        const integrity = Math.max(0, 100 - dmgPct);
        this.elBtnRepair.textContent = `🔧 修理 (${integrity}%)`;
        this.elBtnRepair.classList.remove('hidden');
        this.elBtnRepair.classList.toggle('dmg-severe', dmgPct >= 45);
        this.elBtnRepair.classList.toggle('dmg-warn', dmgPct < 45);
      } else {
        this.elBtnRepair.classList.add('hidden');
      }
    }

    // 4. Live Physics Telemetry (G-Force + 4-Wheel Normal Load + Body Roll/Pitch)
    if (this.elTelem && !this.elTelem.classList.contains('hidden')) {
      const gx = Math.max(-1.2, Math.min(1.2, -physics.accelLat / 9.81));
      const gy = Math.max(-1.2, Math.min(1.2, physics.accelLong / 9.81));
      if (this.elGdot) {
        this.elGdot.style.transform = `translate(${(gx * 26).toFixed(1)}px, ${(gy * 26).toFixed(1)}px)`;
      }
      if (this.elGtext) {
        this.elGtext.textContent = `LAT ${Math.abs(gx).toFixed(2)}G / LONG ${gy >= 0 ? '+' : ''}${gy.toFixed(2)}G`;
      }
      if (this.elRollPitch) {
        const rollDeg = ((physics.bodyRoll * 180) / Math.PI).toFixed(1);
        const pitchDeg = ((physics.bodyPitch * 180) / Math.PI).toFixed(1);
        this.elRollPitch.textContent = `ROLL ${rollDeg}°  PITCH ${pitchDeg}°`;
      }
      const setLoad = (el, valN) => {
        if (!el) return;
        const pctLoad = Math.min(100, Math.max(8, (valN / 9500) * 100));
        el.style.width = `${pctLoad.toFixed(0)}%`;
        el.nextElementSibling.textContent = `${(valN / 1000).toFixed(1)}kN`;
      };
      setLoad(this.elLoadFL, physics.wheelLoads.fl);
      setLoad(this.elLoadFR, physics.wheelLoads.fr);
      setLoad(this.elLoadRL, physics.wheelLoads.rl);
      setLoad(this.elLoadRR, physics.wheelLoads.rr);
    }

    // 5. Live Rotating 2D Minimap Radar (with nearby traffic & red aggressor dots!)
    this._drawMinimap(physics, traffic ? traffic.vehicles : []);

    // 6. Arrival Summary Modal at Shibuya Terminal (9,660m+)
    if (drivingStarted && !this.finishShown && physics.s >= 9660) {
      this.finishShown = true;
      if (this.elFinish && this.elFinishStats) {
        const mins = Math.floor(this.driveTime / 60);
        const secs = Math.floor(this.driveTime % 60).toString().padStart(2, '0');
        this.elFinishStats.innerHTML = `
          <div class="stat-item"><span>走行時間</span><strong>${mins}:${secs}</strong></div>
          <div class="stat-item"><span>最高速度</span><strong>${Math.round(this.maxSpeedKmh)} km/h</strong></div>
          <div class="stat-item"><span>最大横G</span><strong>${this.maxLatG.toFixed(2)} G</strong></div>
        `;
        this.elFinish.classList.remove('hidden');
      }
    }
  }

  _drawMinimap(physics, trafficVehicles = []) {
    if (!this.mapCtx || !this.mapCanvas) return;
    const ctx = this.mapCtx;
    const w = this.mapCanvas.width;
    const h = this.mapCanvas.height;
    ctx.clearRect(0, 0, w, h);

    const cx = w * 0.5;
    const cy = h * 0.62;
    const scale = 0.22;
    const yaw = physics.yaw;
    const cosY = Math.cos(yaw);
    const sinY = Math.sin(yaw);

    const toScreen = (wx, wz) => {
      const dx = wx - physics.position.x;
      const dz = wz - physics.position.z;
      const rx = dx * cosY - dz * sinY;
      const rz = dx * sinY + dz * cosY;
      return [cx + rx * scale, cy + rz * scale];
    };

    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    const sMin = Math.max(0, physics.s - 140);
    const sMax = Math.min(this.spline.totalLength, physics.s + 580);
    ctx.beginPath();
    let first = true;
    for (let s = sMin; s <= sMax; s += 12) {
      const f = this.spline.getFrameAt(s);
      const [sx, sy] = toScreen(f.position.x, f.position.z);
      if (first) {
        ctx.moveTo(sx, sy);
        first = false;
      } else {
        ctx.lineTo(sx, sy);
      }
    }
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
    ctx.lineWidth = 9;
    ctx.stroke();

    const sec = this.spline.getSectionAt(physics.s);
    ctx.strokeStyle = sec.id === 'ohashi_jct' ? '#f59e0b' : sec.id === 'yamate' ? '#38bdf8' : '#34d399';
    ctx.lineWidth = 3.5;
    ctx.stroke();

    // Draw nearby traffic (soft grey dots) & aggressive vehicles (vivid pulsing red dots!)
    for (let i = 0; i < trafficVehicles.length; i++) {
      const tv = trafficVehicles[i];
      if (Math.abs(tv.s - physics.s) > 220) continue;
      const [vx, vy] = toScreen(tv.mesh.position.x, tv.mesh.position.z);
      if (vx < 2 || vx > w - 2 || vy < 2 || vy > h - 2) continue;
      const isAgg = tv.role && tv.role.startsWith('aggressor');
      ctx.fillStyle = isAgg ? '#ef4444' : 'rgba(203, 213, 225, 0.65)';
      ctx.beginPath();
      ctx.arc(vx, vy, isAgg ? 4.2 : 2.2, 0, Math.PI * 2);
      ctx.fill();
    }

    // Player Alphard directional chevron
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.moveTo(cx, cy - 8);
    ctx.lineTo(cx + 5.5, cy + 6);
    ctx.lineTo(cx, cy + 3);
    ctx.lineTo(cx - 5.5, cy + 6);
    ctx.closePath();
    ctx.fill();
  }
}
