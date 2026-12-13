import { hexToRgba, hueShiftShade, rgbaToHex } from './pixelBuffer';
import type { RGBA } from '../types/project';

export interface PalettePreset {
  id: string;
  name: string;
  colors: string[];
}

export const PALETTE_PRESETS: PalettePreset[] = [
  {
    id: 'endesga32',
    name: 'Endesga 32 (通用游戏)',
    colors: [
      '#be4a2f', '#d77643', '#ead4aa', '#e4a672', '#b86f50', '#733e39', '#3e2731', '#a22633',
      '#e43b44', '#f77622', '#feae34', '#fee761', '#63c74d', '#3e8948', '#265c42', '#193c3e',
      '#124e89', '#0099db', '#2ce8f5', '#ffffff', '#c0cbdc', '#8b9bb4', '#5a6988', '#3a4466',
      '#262b44', '#181425', '#ff0044', '#68386c', '#b55088', '#f6757a', '#e8b796', '#c28569',
    ],
  },
  {
    id: 'sweetie16',
    name: 'Sweetie 16 (柔和复古)',
    colors: [
      '#1a1c2c', '#5d275d', '#b13e53', '#ef7d57', '#ffcd75', '#a7f070', '#38b764', '#257179',
      '#29366f', '#3b5dc9', '#41a6f6', '#73eff7', '#f4f4f4', '#94b0c2', '#566c86', '#333c57',
    ],
  },
  {
    id: 'pico8',
    name: 'PICO-8 (经典16色)',
    colors: [
      '#000000', '#1d2b53', '#7e2553', '#008751', '#ab5236', '#5f574f', '#c2c3c7', '#fff1e8',
      '#ff004d', '#ffa300', '#ffec27', '#00e436', '#29adff', '#83769c', '#ff77a8', '#ffccaa',
    ],
  },
  {
    id: 'fantasy24',
    name: 'Fantasy RPG 24 (奇幻冒险)',
    colors: [
      '#141013', '#3b1725', '#73172d', '#b4202a', '#df3e23', '#fa6a0a', '#f9a31b', '#ffd541',
      '#fffc40', '#d6f264', '#9cdb43', '#59c135', '#14a02e', '#1a7a3e', '#24523b', '#122020',
      '#143464', '#285cc4', '#249fde', '#20d6c7', '#a6fcdb', '#ffffff', '#b3b9d1', '#6d758d',
    ],
  },
  {
    id: 'cyber16',
    name: 'Cyberpunk 16 (赛博霓虹)',
    colors: [
      '#0b0c15', '#1e1b33', '#3d2c5e', '#6f3e8c', '#b94498', '#ff3c7d', '#ff98b6', '#ffffff',
      '#05f2db', '#04b2d9', '#1b65a6', '#16325b', '#f2e205', '#f28705', '#42f59b', '#7b87a6',
    ],
  },
  {
    id: 'dungeon16',
    name: 'Dungeon Dark 16 (暗黑地牢)',
    colors: [
      '#0f0d13', '#231c28', '#3e2d3b', '#63434c', '#8f5d5d', '#bd8874', '#e5c1a4', '#f7ebd2',
      '#394a50', '#577277', '#819796', '#a8b5b2', '#752438', '#a53030', '#cf573c', '#da863e',
    ],
  },
  {
    id: 'gameboy4',
    name: 'GameBoy 4 (掌机四色)',
    colors: ['#0f380f', '#306230', '#8bac0f', '#9bbc0f'],
  },
];

export function getPaletteById(id: string): PalettePreset {
  return PALETTE_PRESETS.find((p) => p.id === id) ?? PALETTE_PRESETS[0];
}

export function generateHueShiftedRamp(baseHex: string, steps = 4): string[] {
  const base = hexToRgba(baseHex);
  const ramp: string[] = [];
  const half = Math.floor(steps / 2);

  for (let i = half; i >= 1; i--) {
    const darker = hueShiftShade(base, 'darker', i * 13);
    ramp.push(rgbaToHex(darker));
  }
  ramp.push(rgbaToHex(base));
  for (let i = 1; i <= steps - half - 1; i++) {
    const lighter = hueShiftShade(base, 'lighter', i * 13);
    ramp.push(rgbaToHex(lighter));
  }
  return ramp;
}

export function extractPaletteFromBuffer(
  buf: Uint8ClampedArray,
  maxColors = 24,
): string[] {
  const counts = new Map<string, number>();
  for (let i = 0; i < buf.length; i += 4) {
    if (buf[i + 3] < 64) continue;
    const rgba: RGBA = [buf[i], buf[i + 1], buf[i + 2], 255];
    const hex = rgbaToHex(rgba);
    counts.set(hex, (counts.get(hex) ?? 0) + 1);
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, maxColors)
    .map(([hex]) => hex);
}

/**
 * Extracts a color-complete reference palette that preserves rare accent colors
 * (eyes, lantern glow, weapon speculars) via farthest-point LAB diversity selection.
 */
export function extractDiverseReferencePalette(
  buf: Uint8ClampedArray,
  maxColors = 128,
): string[] {
  const counts = new Map<string, { count: number; rgba: RGBA }>();
  for (let i = 0; i < buf.length; i += 4) {
    if (buf[i + 3] < 110) continue;
    const rgba: RGBA = [buf[i], buf[i + 1], buf[i + 2], 255];
    const hex = rgbaToHex(rgba);
    const prev = counts.get(hex);
    if (prev) prev.count += 1;
    else counts.set(hex, { count: 1, rgba });
  }

  const all = [...counts.entries()];
  if (all.length <= maxColors) {
    return all.sort((a, b) => b[1].count - a[1].count).map(([hex]) => hex);
  }

  // Start with the single most frequent color, then iteratively pick the farthest unique color
  all.sort((a, b) => b[1].count - a[1].count);
  const selected: Array<{ hex: string; rgba: RGBA }> = [
    { hex: all[0][0], rgba: all[0][1].rgba },
  ];
  const minDistSq = new Float32Array(all.length);
  for (let i = 0; i < all.length; i++) {
    const c = all[i][1].rgba;
    const dr = c[0] - selected[0].rgba[0];
    const dg = c[1] - selected[0].rgba[1];
    const db = c[2] - selected[0].rgba[2];
    minDistSq[i] = dr * dr + dg * dg + db * db;
  }

  while (selected.length < maxColors) {
    let bestIdx = -1;
    let bestScore = -1;
    for (let i = 0; i < all.length; i++) {
      if (minDistSq[i] <= 0) continue;
      // Weight chroma/distance strongly with slight frequency tie-breaker
      const score = minDistSq[i] * (1 + Math.log2(all[i][1].count + 1) * 0.08);
      if (score > bestScore) {
        bestScore = score;
        bestIdx = i;
      }
    }
    if (bestIdx === -1) break;
    const picked = { hex: all[bestIdx][0], rgba: all[bestIdx][1].rgba };
    selected.push(picked);
    minDistSq[bestIdx] = 0;

    for (let i = 0; i < all.length; i++) {
      if (minDistSq[i] <= 0) continue;
      const c = all[i][1].rgba;
      const dr = c[0] - picked.rgba[0];
      const dg = c[1] - picked.rgba[1];
      const db = c[2] - picked.rgba[2];
      const d2 = dr * dr + dg * dg + db * db;
      if (d2 < minDistSq[i]) minDistSq[i] = d2;
    }
  }

  return selected.map((s) => s.hex);
}
