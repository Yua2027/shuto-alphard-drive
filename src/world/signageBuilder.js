import * as THREE from 'three';

/**
 * Generates crisp, authentic Metropolitan Expressway (首都高) Japanese overhead
 * directional signboards and LED Variable Message Signs (電光掲示板) on high-DPI canvases.
 */

export function createHighwaySignTexture({
  bg = '#006837', // Shuto green (#006837) or Bayshore blue (#005ca9)
  routeCode = 'B',
  routeColor = '#005ca9',
  titleJa = '湾岸線',
  subJa = '大井JCT → 山手トンネル',
  titleEn = 'BAYSHORE ROUTE / YAMATE TUNNEL',
  distance = '1.5km',
  arrow = '↑',
  isVms = false,
}) {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 320;
  const ctx = canvas.getContext('2d');

  if (isVms) {
    // Glowing Japanese highway LED matrix board (電光掲示板)
    ctx.fillStyle = '#0d0f12';
    ctx.fillRect(0, 0, 1024, 320);
    ctx.strokeStyle = '#333b44';
    ctx.lineWidth = 14;
    ctx.strokeRect(10, 10, 1004, 300);

    // Subtle LED pixel matrix feel
    ctx.fillStyle = '#ff9d1c';
    ctx.font = '700 66px "Noto Sans JP", "Hiragino Sans", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(titleJa, 512, 112);

    ctx.fillStyle = '#4ade80';
    ctx.font = '700 50px "Noto Sans JP", "Hiragino Sans", sans-serif';
    ctx.fillText(subJa, 512, 214);
  } else {
    // Classic Metropolitan Expressway retro-reflective aluminum signboard
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, 1024, 320);

    // Crisp white inner reflective border
    ctx.strokeStyle = '#f3f6f4';
    ctx.lineWidth = 10;
    roundRect(ctx, 16, 16, 992, 288, 22);
    ctx.stroke();

    // Route shield emblem on top-left
    ctx.fillStyle = '#ffffff';
    roundRect(ctx, 44, 42, 116, 116, 18);
    ctx.fill();
    ctx.fillStyle = routeColor;
    roundRect(ctx, 52, 50, 100, 100, 14);
    ctx.fill();

    ctx.fillStyle = '#ffffff';
    ctx.font = '800 54px "Inter", "Helvetica Neue", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(routeCode, 102, 104);

    // Primary Japanese destination text
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'left';
    ctx.font = '700 68px "Noto Sans JP", "Hiragino Sans", sans-serif';
    ctx.fillText(titleJa, 188, 98);

    // Sub-destination line
    ctx.font = '600 44px "Noto Sans JP", "Hiragino Sans", sans-serif';
    ctx.fillStyle = '#e6f5ec';
    ctx.fillText(subJa, 188, 180);

    // English translation line
    ctx.font = '600 28px "Inter", "Helvetica Neue", sans-serif';
    ctx.fillStyle = '#c8e4d4';
    ctx.fillText(titleEn, 188, 246);

    // Right-hand distance & directional arrow
    ctx.textAlign = 'right';
    ctx.fillStyle = '#ffffff';
    if (distance) {
      ctx.font = '700 56px "Inter", "Noto Sans JP", sans-serif';
      ctx.fillText(distance, 968, 108);
    }
    if (arrow) {
      ctx.font = '800 92px "Inter", sans-serif';
      ctx.fillText(arrow, 962, 218);
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

export function createChevronTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = '#181a1d';
  ctx.fillRect(0, 0, 256, 128);
  ctx.fillStyle = '#facc15';
  for (let i = 0; i < 2; i++) {
    const ox = i * 124 + 28;
    ctx.beginPath();
    ctx.moveTo(ox + 64, 14);
    ctx.lineTo(ox + 18, 64);
    ctx.lineTo(ox + 64, 114);
    ctx.lineTo(ox + 102, 114);
    ctx.lineTo(ox + 56, 64);
    ctx.lineTo(ox + 102, 14);
    ctx.closePath();
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
