import * as THREE from 'three';
import type { RoadWorld } from './types';
import { seededRandom } from '../../utils/roadSceneMath';

/**
 * Tiny 128x256 procedural road texture tailored to each world.
 */
export function createRoadTexture(world: RoadWorld, maxAnisotropy: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;

  if (world === 'cross') {
    // Churned mud: brown with darker tyre ruts, puddles, and snow along the edges.
    ctx.fillStyle = '#5b4330';
    ctx.fillRect(0, 0, 128, 256);
    const rand = seededRandom(17);
    for (let y = 0; y < 256; y += 4) {
      for (let x = 0; x < 128; x += 4) {
        const s = rand();
        ctx.fillStyle = s < 0.3 ? '#4a3626' : s < 0.6 ? '#634a35' : s < 0.85 ? '#6e5440' : '#3e2d20';
        ctx.fillRect(x, y, 4, 4);
      }
    }
    // Ruts where the wheels go.
    ctx.fillStyle = 'rgba(40, 28, 18, 0.75)';
    for (const x of [38, 58, 74, 92]) {
      for (let y = 0; y < 256; y += 2) ctx.fillRect(x + Math.round(Math.sin(y / 23 + x) * 2), y, 4, 2);
    }
    // Puddles with a bit of sky in them.
    for (let i = 0; i < 4; i++) {
      const px = 30 + rand() * 68;
      const py = rand() * 256;
      ctx.fillStyle = '#3b3026';
      ctx.beginPath();
      ctx.ellipse(px, py, 9 + rand() * 8, 5 + rand() * 6, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = 'rgba(148, 163, 184, 0.45)';
      ctx.beginPath();
      ctx.ellipse(px - 2, py - 1, 5, 2.5, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    // Trampled snow on both sides, ragged where it meets the mud.
    for (let y = 0; y < 256; y += 2) {
      const l = 10 + Math.round((Math.sin(y / 9) + Math.sin(y / 4.3)) * 3 + rand() * 4);
      const r = 10 + Math.round((Math.cos(y / 11) + Math.sin(y / 5.1)) * 3 + rand() * 4);
      ctx.fillStyle = '#e8edf2';
      ctx.fillRect(0, y, l, 2);
      ctx.fillRect(128 - r, y, r, 2);
      ctx.fillStyle = '#b9b2a8';
      ctx.fillRect(l, y, 2, 2);
      ctx.fillRect(126 - r, y, 2, 2);
    }
  } else if (world === 'city') {
    ctx.fillStyle = '#292d34';
    ctx.fillRect(0, 0, 128, 256);
    for (let y = 0; y < 256; y += 4) {
      for (let x = 0; x < 128; x += 4) {
        const s = 38 + ((x * 17 + y * 9) % 10);
        ctx.fillStyle = `rgb(${s},${s + 2},${s + 5})`;
        ctx.fillRect(x, y, 4, 4);
      }
    }
    ctx.fillStyle = '#94a3b8';
    ctx.fillRect(0, 0, 5, 256);
    ctx.fillRect(123, 0, 5, 256);
    ctx.fillStyle = '#facc15';
    ctx.fillRect(59, 0, 4, 256);
    ctx.fillRect(66, 0, 4, 256);
    ctx.fillStyle = '#e2e8f0';
    ctx.fillRect(28, 20, 3, 84);
    ctx.fillRect(97, 20, 3, 84);
  } else {
    ctx.fillStyle = '#33363d';
    ctx.fillRect(0, 0, 128, 256);
    for (let y = 0; y < 256; y += 4) {
      for (let x = 0; x < 128; x += 4) {
        const shade = 48 + ((x * 13 + y * 7) % 12);
        ctx.fillStyle = `rgb(${shade},${shade + 2},${shade + 6})`;
        ctx.fillRect(x, y, 4, 4);
      }
    }
    ctx.fillStyle = '#e2e8f0';
    ctx.fillRect(6, 0, 4, 256);
    ctx.fillRect(118, 0, 4, 256);
    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(62, 24, 4, 112);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.anisotropy = Math.min(8, Math.max(1, maxAnisotropy));
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Tiny 64x128 procedural building facade + optional night emissive glow map.
 */
export function createBuildingTextures(
  style: 'towers' | 'blocks',
  isNight: boolean
): { map: THREE.CanvasTexture; emissiveMap: THREE.CanvasTexture | null } {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;

  let glowCanvas: HTMLCanvasElement | null = null;
  let glowCtx: CanvasRenderingContext2D | null = null;
  if (isNight) {
    glowCanvas = document.createElement('canvas');
    glowCanvas.width = 64;
    glowCanvas.height = 128;
    glowCtx = glowCanvas.getContext('2d')!;
    glowCtx.fillStyle = '#000000';
    glowCtx.fillRect(0, 0, 64, 128);
  }

  if (style === 'towers') {
    ctx.fillStyle = isNight ? '#111827' : '#475569';
    ctx.fillRect(0, 0, 64, 128);
    for (let y = 6; y < 124; y += 10) {
      for (let x = 6; x < 58; x += 10) {
        const hash = (x * 13 + y * 7) % 7;
        const lit = hash !== 0 && hash !== 3;
        if (isNight) {
          const warm = hash % 2 === 0 ? '#ffe58f' : '#ffd166';
          ctx.fillStyle = lit ? warm : '#0b1120';
          if (lit && glowCtx) {
            glowCtx.fillStyle = warm;
            glowCtx.fillRect(x, y, 6, 6);
          }
        } else {
          ctx.fillStyle = lit ? '#93c5fd' : '#334155';
        }
        ctx.fillRect(x, y, 6, 6);
      }
    }
  } else {
    // Cream limestone with tall windows and wrought-iron balconies.
    ctx.fillStyle = isNight ? '#2b2a2f' : '#e8e0d2';
    ctx.fillRect(0, 0, 64, 128);
    ctx.fillStyle = isNight ? '#1f1e24' : '#d2c7b4';
    ctx.fillRect(0, 0, 64, 4);
    ctx.fillRect(0, 42, 64, 3);
    ctx.fillRect(0, 84, 64, 3);
    for (let y = 10; y < 120; y += 26) {
      for (let x = 8; x < 56; x += 16) {
        const lit = (x * 7 + y * 11) % 3 !== 0;
        if (isNight) {
          const glowCol = lit ? '#ffdf85' : '#11131a';
          ctx.fillStyle = glowCol;
          if (lit && glowCtx) {
            glowCtx.fillStyle = glowCol;
            glowCtx.fillRect(x, y, 8, 15);
          }
        } else {
          ctx.fillStyle = '#334155';
        }
        ctx.fillRect(x, y, 8, 15);
        ctx.fillStyle = '#1e293b';
        ctx.fillRect(x - 1, y + 12, 10, 2);
      }
    }
  }

  const map = new THREE.CanvasTexture(canvas);
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.magFilter = THREE.NearestFilter;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.colorSpace = THREE.SRGBColorSpace;

  let emissiveMap: THREE.CanvasTexture | null = null;
  if (glowCanvas) {
    emissiveMap = new THREE.CanvasTexture(glowCanvas);
    emissiveMap.wrapS = THREE.RepeatWrapping;
    emissiveMap.wrapT = THREE.RepeatWrapping;
    emissiveMap.magFilter = THREE.NearestFilter;
    emissiveMap.minFilter = THREE.LinearMipmapLinearFilter;
    emissiveMap.colorSpace = THREE.SRGBColorSpace;
  }

  return { map, emissiveMap };
}
