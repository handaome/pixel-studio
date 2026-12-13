import {
  createBuffer,
  getPixel,
  hslToRgb,
  hueShiftShade,
  setPixel,
} from './pixelBuffer';
import {
  PartId,
  type AssetArchetype,
  type AssetCategory,
  type ColorScheme,
  type GeneratorOptions,
  type OutlineStyle,
  type PartIdValue,
  type RGBA,
  type ShadingStyle,
} from '../types/project';

export interface GeneratedAsset {
  pixels: Uint8ClampedArray;
  rigPartMap: Uint8Array;
  name: string;
  suggestedPalette: string[];
  metadata: {
    category: AssetCategory;
    archetype: AssetArchetype;
    facing: 'right' | 'front';
  };
}

export const CATEGORY_ARCHETYPES: Record<
  AssetCategory,
  Array<{ id: AssetArchetype; label: string }>
> = {
  character: [
    { id: 'knight', label: '骑士' },
    { id: 'mage', label: '法师' },
    { id: 'ranger', label: '游侠' },
    { id: 'cyber', label: '赛博猎手' },
    { id: 'adventurer', label: '冒险者' },
  ],
  monster: [
    { id: 'slime', label: '史莱姆' },
    { id: 'goblin', label: '哥布林' },
    { id: 'skeleton', label: '骷髅兵' },
    { id: 'ghost', label: '幽灵' },
    { id: 'mech', label: '机甲守卫' },
    { id: 'dragon', label: '幼龙' },
  ],
  item: [
    { id: 'sword', label: '圣剑' },
    { id: 'staff', label: '法杖' },
    { id: 'potion', label: '药水瓶' },
    { id: 'shield', label: '盾牌' },
    { id: 'chest', label: '宝箱' },
    { id: 'gem', label: '宝石' },
  ],
  tile: [
    { id: 'grass_tile', label: '无缝草地砖' },
    { id: 'stone_brick', label: '无缝石砖' },
    { id: 'water_tile', label: '无缝水面砖' },
    { id: 'tree_prop', label: '像素古树' },
    { id: 'torch_prop', label: '火把道具' },
  ],
};

export function createRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface ColorRamp {
  hi: RGBA;
  base: RGBA;
  sh: RGBA;
  deep: RGBA;
}

function makeRamp(baseHexOrRgb: RGBA): ColorRamp {
  const base: RGBA = [baseHexOrRgb[0], baseHexOrRgb[1], baseHexOrRgb[2], 255];
  return {
    hi: hueShiftShade(base, 'lighter', 18),
    base,
    sh: hueShiftShade(base, 'darker', 16),
    deep: hueShiftShade(base, 'darker', 30),
  };
}

function pickSchemeBase(scheme: ColorScheme, rng: () => number): {
  primary: RGBA;
  accent: RGBA;
  metal: RGBA;
  skin: RGBA;
  hair: RGBA;
} {
  const schemeHues: Record<Exclude<ColorScheme, 'auto'>, [number, number]> = {
    crimson: [352, 38],
    azure: [212, 185],
    emerald: [142, 48],
    gold: [44, 215],
    shadow: [265, 330],
    neon: [182, 315],
  };

  let h1: number;
  let h2: number;
  if (scheme === 'auto') {
    h1 = Math.floor(rng() * 360);
    h2 = (h1 + 140 + Math.floor(rng() * 80)) % 360;
  } else {
    [h1, h2] = schemeHues[scheme];
    h1 = (h1 + Math.floor((rng() - 0.5) * 18) + 360) % 360;
  }

  const [pr, pg, pb] = hslToRgb(h1, scheme === 'neon' ? 88 : 66, scheme === 'shadow' ? 42 : 52);
  const [ar, ag, ab] = hslToRgb(h2, 80, 56);

  const skinChoices: RGBA[] = [
    [244, 204, 174, 255],
    [226, 174, 138, 255],
    [194, 138, 102, 255],
    [252, 218, 194, 255],
  ];
  const hairChoices: RGBA[] = [
    [68, 42, 36, 255],
    [192, 124, 52, 255],
    [232, 208, 108, 255],
    [54, 72, 122, 255],
    [176, 48, 68, 255],
    [220, 226, 236, 255],
  ];

  return {
    primary: [pr, pg, pb, 255],
    accent: [ar, ag, ab, 255],
    metal: [168, 184, 206, 255],
    skin: skinChoices[Math.floor(rng() * skinChoices.length)],
    hair: hairChoices[Math.floor(rng() * hairChoices.length)],
  };
}

class CanonicalCanvas {
  readonly width = 32;
  readonly height = 32;
  readonly pixels = createBuffer(32, 32);
  readonly parts = new Uint8Array(32 * 32);
  private shading: ShadingStyle;

  constructor(shading: ShadingStyle) {
    this.shading = shading;
  }

  plot(x: number, y: number, rgba: RGBA, part: PartIdValue): void {
    const rx = Math.round(x);
    const ry = Math.round(y);
    if (rx < 0 || ry < 0 || rx >= this.width || ry >= this.height) return;
    setPixel(this.pixels, this.width, this.height, rx, ry, rgba);
    this.parts[ry * this.width + rx] = part;
  }

  plotShaded(
    x: number,
    y: number,
    ramp: ColorRamp,
    part: PartIdValue,
    lightScore: number,
  ): void {
    const rx = Math.round(x);
    const ry = Math.round(y);
    if (rx < 0 || ry < 0 || rx >= this.width || ry >= this.height) return;
    let col: RGBA;
    if (this.shading === 'flat') {
      col = ramp.base;
    } else if (this.shading === 'dither') {
      const checker = ((rx + ry) & 1) === 0;
      if (lightScore > 0.45) col = ramp.hi;
      else if (lightScore > 0.15) col = checker ? ramp.hi : ramp.base;
      else if (lightScore > -0.22) col = ramp.base;
      else if (lightScore > -0.5) col = checker ? ramp.base : ramp.sh;
      else col = ramp.sh;
    } else {
      if (lightScore > 0.35) col = ramp.hi;
      else if (lightScore > -0.25) col = ramp.base;
      else col = ramp.sh;
    }
    this.plot(rx, ry, col, part);
  }

  rect(
    x: number,
    y: number,
    w: number,
    h: number,
    rampOrColor: ColorRamp | RGBA,
    part: PartIdValue,
  ): void {
    if (Array.isArray(rampOrColor)) {
      for (let dy = 0; dy < h; dy++) {
        for (let dx = 0; dx < w; dx++) {
          this.plot(x + dx, y + dy, rampOrColor, part);
        }
      }
      return;
    }
    for (let dy = 0; dy < h; dy++) {
      for (let dx = 0; dx < w; dx++) {
        const nx = w > 1 ? dx / (w - 1) : 0.5;
        const ny = h > 1 ? dy / (h - 1) : 0.5;
        const light = (0.5 - ny) * 0.8 + (0.45 - nx) * 0.5;
        this.plotShaded(x + dx, y + dy, rampOrColor, part, light);
      }
    }
  }

  ellipse(
    cx: number,
    cy: number,
    rx: number,
    ry: number,
    ramp: ColorRamp,
    part: PartIdValue,
  ): void {
    const minX = Math.floor(cx - rx);
    const maxX = Math.ceil(cx + rx);
    const minY = Math.floor(cy - ry);
    const maxY = Math.ceil(cy + ry);
    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        const dx = (x - cx) / Math.max(0.5, rx);
        const dy = (y - cy) / Math.max(0.5, ry);
        if (dx * dx + dy * dy <= 1.02) {
          const light = -dy * 0.55 - dx * 0.4;
          this.plotShaded(x, y, ramp, part, light);
        }
      }
    }
  }

  line(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    rgba: RGBA,
    part: PartIdValue,
  ): void {
    let cx = Math.round(x0);
    let cy = Math.round(y0);
    const tx = Math.round(x1);
    const ty = Math.round(y1);
    const dx = Math.abs(tx - cx);
    const dy = Math.abs(ty - cy);
    const sx = cx < tx ? 1 : -1;
    const sy = cy < ty ? 1 : -1;
    let err = dx - dy;
    while (true) {
      this.plot(cx, cy, rgba, part);
      if (cx === tx && cy === ty) break;
      const e2 = 2 * err;
      if (e2 > -dy) {
        err -= dy;
        cx += sx;
      }
      if (e2 < dx) {
        err += dx;
        cy += sy;
      }
    }
  }
}

function drawCharacterWeapon(
  c: CanonicalCanvas,
  weapon: GeneratorOptions['weapon'],
  handX: number,
  handY: number,
  metalRamp: ColorRamp,
  accentRamp: ColorRamp,
  woodRamp: ColorRamp,
): void {
  if (weapon === 'none') return;
  if (weapon === 'sword') {
    // Hilt & pommel
    c.plot(handX - 1, handY + 1, accentRamp.sh, PartId.WEAPON);
    c.plot(handX, handY, woodRamp.base, PartId.WEAPON);
    // Crossguard
    c.line(handX - 1, handY - 1, handX + 2, handY - 1, accentRamp.hi, PartId.WEAPON);
    // Blade pointing up-right
    for (let i = 2; i <= 9; i++) {
      const bx = handX + Math.floor(i * 0.5);
      const by = handY - i;
      c.plot(bx, by, i >= 8 ? [255, 255, 255, 255] : metalRamp.hi, PartId.WEAPON);
      if (i < 8) {
        c.plot(bx + 1, by, metalRamp.base, PartId.WEAPON);
      }
    }
  } else if (weapon === 'dagger') {
    c.plot(handX, handY, woodRamp.base, PartId.WEAPON);
    c.line(handX - 1, handY - 1, handX + 1, handY - 1, accentRamp.base, PartId.WEAPON);
    for (let i = 2; i <= 5; i++) {
      c.plot(handX + Math.floor(i * 0.5), handY - i, metalRamp.hi, PartId.WEAPON);
    }
  } else if (weapon === 'axe') {
    for (let i = -2; i <= 7; i++) {
      c.plot(handX + 1, handY - i, woodRamp.base, PartId.WEAPON);
    }
    c.rect(handX + 2, handY - 7, 3, 4, metalRamp, PartId.WEAPON);
    c.plot(handX + 4, handY - 6, [255, 255, 255, 255], PartId.WEAPON);
    c.plot(handX + 4, handY - 5, [255, 255, 255, 255], PartId.WEAPON);
  } else if (weapon === 'staff') {
    for (let i = -4; i <= 8; i++) {
      c.plot(handX + 1, handY - i, woodRamp.base, PartId.WEAPON);
    }
    // Glowing orb top
    c.ellipse(handX + 1, handY - 10, 2, 2, accentRamp, PartId.WEAPON);
    c.plot(handX + 1, handY - 11, [255, 255, 255, 255], PartId.WEAPON);
  } else if (weapon === 'bow') {
    for (let dy = -5; dy <= 5; dy++) {
      const curve = Math.round(2 - (dy * dy) / 14);
      c.plot(handX + curve, handY + dy, woodRamp.base, PartId.WEAPON);
    }
    c.line(handX, handY - 5, handX, handY + 5, [226, 232, 240, 255], PartId.WEAPON);
  }
}

function buildCharacter(c: CanonicalCanvas, opts: GeneratorOptions, rng: () => number): string {
  const { primary, accent, metal, skin, hair } = pickSchemeBase(opts.colorScheme, rng);
  const primRamp = makeRamp(primary);
  const accRamp = makeRamp(accent);
  const metalRamp = makeRamp(metal);
  const skinRamp = makeRamp(skin);
  const hairRamp = makeRamp(hair);
  const woodRamp = makeRamp([146, 94, 52, 255]);
  const darkPants = makeRamp([54, 62, 86, 255]);

  const isFront = opts.facing === 'front';
  const cx = 15;
  const archetype = opts.archetype;

  // Back accessory (cape or wings)
  if (opts.accessory === 'cape') {
    c.rect(cx - 5, 14, 10, 12, accRamp, PartId.ACCESSORY);
    c.rect(cx - 6, 22, 12, 4, accRamp, PartId.ACCESSORY);
  } else if (opts.accessory === 'wings') {
    for (let i = 0; i < 6; i++) {
      c.line(cx - 3, 16, cx - 9, 10 + i, accRamp.hi, PartId.ACCESSORY);
      c.line(cx + 3, 16, cx + 9, 10 + i, accRamp.hi, PartId.ACCESSORY);
    }
  }

  // Legs & boots (bottom anchored around y = 29)
  const legRamp = archetype === 'knight' ? metalRamp : darkPants;
  const bootRamp = archetype === 'knight' ? metalRamp : woodRamp;
  if (isFront) {
    c.rect(cx - 4, 22, 3, 5, legRamp, PartId.LEFT_LEG);
    c.rect(cx + 2, 22, 3, 5, legRamp, PartId.RIGHT_LEG);
    c.rect(cx - 4, 27, 3, 2, bootRamp, PartId.LEFT_LEG);
    c.rect(cx + 2, 27, 3, 2, bootRamp, PartId.RIGHT_LEG);
  } else {
    // 3/4 stance: back leg slightly left, front leg slightly forward
    c.rect(cx - 4, 22, 3, 5, legRamp, PartId.LEFT_LEG);
    c.rect(cx - 4, 27, 3, 2, bootRamp, PartId.LEFT_LEG);
    c.rect(cx + 1, 22, 3, 5, legRamp, PartId.RIGHT_LEG);
    c.rect(cx + 1, 27, 4, 2, bootRamp, PartId.RIGHT_LEG);
  }

  // Back arm
  const armRamp = archetype === 'knight' ? metalRamp : primRamp;
  c.rect(cx - 6, 15, 2, 6, armRamp, PartId.LEFT_ARM);
  c.rect(cx - 6, 20, 2, 2, skinRamp, PartId.LEFT_ARM);

  // Torso
  const torsoRamp = archetype === 'knight' ? metalRamp : primRamp;
  c.rect(cx - 4, 14, 9, 9, torsoRamp, PartId.TORSO);
  if (archetype === 'knight') {
    // Breastplate highlight & belt
    c.rect(cx - 3, 15, 7, 3, primRamp, PartId.TORSO);
    c.rect(cx - 4, 20, 9, 2, accRamp, PartId.TORSO);
    c.plot(cx, 20, [254, 224, 102, 255], PartId.TORSO);
  } else if (archetype === 'mage') {
    // Flowing robe lower skirt
    c.rect(cx - 5, 20, 11, 6, primRamp, PartId.TORSO);
    c.rect(cx - 1, 15, 3, 9, accRamp, PartId.TORSO);
  } else if (archetype === 'cyber') {
    // Neon stripe jacket
    c.rect(cx - 4, 14, 2, 8, accRamp, PartId.TORSO);
    c.rect(cx + 3, 14, 2, 8, accRamp, PartId.TORSO);
  } else {
    // Belt & tunic trim
    c.rect(cx - 4, 20, 9, 1, woodRamp, PartId.TORSO);
    c.plot(cx, 20, accRamp.hi, PartId.TORSO);
  }

  // Head
  const headBaseRamp = archetype === 'knight' || opts.accessory === 'helmet' ? metalRamp : skinRamp;
  c.ellipse(cx, 9, 4.4, 4.4, headBaseRamp, PartId.HEAD);

  // Hair / Headgear / Eyes
  const eyeColor: RGBA =
    archetype === 'cyber'
      ? accRamp.hi
      : archetype === 'mage'
        ? [255, 232, 120, 255]
        : [24, 24, 38, 255];

  if (archetype === 'knight' || opts.accessory === 'helmet') {
    // Visor slit & crest
    c.rect(cx - 2, 8, 6, 2, [24, 20, 36, 255], PartId.HEAD);
    c.plot(cx + 1, 9, [115, 239, 247, 255], PartId.EYES);
    c.plot(cx + 3, 9, [115, 239, 247, 255], PartId.EYES);
    c.rect(cx - 1, 3, 3, 2, accRamp, PartId.ACCESSORY);
  } else {
    // Hair or Hood
    if (archetype === 'mage' || opts.accessory === 'hat') {
      c.rect(cx - 6, 6, 13, 2, primRamp, PartId.ACCESSORY);
      c.rect(cx - 4, 3, 8, 3, primRamp, PartId.ACCESSORY);
      c.rect(cx - 2, 1, 5, 2, accRamp, PartId.ACCESSORY);
    } else if (archetype === 'ranger') {
      c.rect(cx - 5, 4, 10, 4, primRamp, PartId.HEAD);
      c.rect(cx - 5, 8, 2, 4, primRamp, PartId.HEAD);
    } else {
      c.rect(cx - 4, 4, 9, 3, hairRamp, PartId.HEAD);
      if (rng() > 0.45) {
        c.plot(cx - 3, 3, hairRamp.hi, PartId.HEAD);
        c.plot(cx + 1, 3, hairRamp.hi, PartId.HEAD);
      }
      c.rect(cx - 4, 7, 2, 3, hairRamp, PartId.HEAD);
    }

    if (archetype === 'cyber') {
      c.rect(cx - 1, 8, 6, 2, accRamp, PartId.EYES);
      c.plot(cx + 2, 8, [255, 255, 255, 255], PartId.EYES);
    } else if (isFront) {
      c.plot(cx - 2, 9, eyeColor, PartId.EYES);
      c.plot(cx + 2, 9, eyeColor, PartId.EYES);
      c.plot(cx - 2, 8, [255, 255, 255, 255], PartId.EYES);
      c.plot(cx + 2, 8, [255, 255, 255, 255], PartId.EYES);
    } else {
      c.plot(cx + 1, 9, eyeColor, PartId.EYES);
      c.plot(cx + 3, 9, eyeColor, PartId.EYES);
      c.plot(cx + 1, 8, [255, 255, 255, 255], PartId.EYES);
      c.plot(cx + 3, 8, [255, 255, 255, 255], PartId.EYES);
    }
  }

  if (opts.accessory === 'horns') {
    c.line(cx - 3, 5, cx - 5, 2, accRamp.hi, PartId.ACCESSORY);
    c.line(cx + 3, 5, cx + 5, 2, accRamp.hi, PartId.ACCESSORY);
  }

  // Front arm + Weapon
  c.rect(cx + 4, 15, 3, 5, armRamp, PartId.RIGHT_ARM);
  c.rect(cx + 5, 19, 2, 2, skinRamp, PartId.RIGHT_ARM);
  drawCharacterWeapon(c, opts.weapon, cx + 6, 19, metalRamp, accRamp, woodRamp);

  const labelMap: Record<string, string> = {
    knight: '骑士',
    mage: '法师',
    ranger: '游侠',
    cyber: '赛博猎手',
    adventurer: '冒险者',
  };
  return labelMap[archetype] ?? '像素角色';
}

function buildMonster(c: CanonicalCanvas, opts: GeneratorOptions, rng: () => number): string {
  const { primary, accent, metal } = pickSchemeBase(opts.colorScheme, rng);
  const primRamp = makeRamp(primary);
  const accRamp = makeRamp(accent);
  const metalRamp = makeRamp(metal);
  const boneRamp = makeRamp([232, 226, 210, 255]);
  const cx = 15;

  if (opts.archetype === 'slime') {
    c.ellipse(cx, 21, 9, 7, primRamp, PartId.TORSO);
    c.rect(cx - 8, 24, 17, 4, primRamp, PartId.TORSO);
    // Glossy specular highlights
    c.rect(cx - 5, 16, 3, 2, primRamp, PartId.TORSO);
    c.plot(cx - 5, 16, [255, 255, 255, 255], PartId.TORSO);
    c.plot(cx - 4, 16, [255, 255, 255, 255], PartId.TORSO);
    // Eyes
    c.rect(cx - 3, 20, 2, 3, [20, 18, 30, 255], PartId.EYES);
    c.rect(cx + 2, 20, 2, 3, [20, 18, 30, 255], PartId.EYES);
    c.plot(cx - 3, 20, [255, 255, 255, 255], PartId.EYES);
    c.plot(cx + 2, 20, [255, 255, 255, 255], PartId.EYES);
    return '史莱姆';
  }

  if (opts.archetype === 'ghost') {
    c.ellipse(cx, 12, 6, 6, primRamp, PartId.HEAD);
    c.rect(cx - 6, 13, 13, 10, primRamp, PartId.TORSO);
    // Floating lower wisps
    c.rect(cx - 6, 23, 3, 4, primRamp, PartId.ACCESSORY);
    c.rect(cx - 1, 23, 3, 5, primRamp, PartId.ACCESSORY);
    c.rect(cx + 4, 23, 3, 3, primRamp, PartId.ACCESSORY);
    // Glowing eyes
    c.rect(cx - 3, 11, 2, 2, accRamp, PartId.EYES);
    c.rect(cx + 2, 11, 2, 2, accRamp, PartId.EYES);
    c.plot(cx - 3, 11, [255, 255, 255, 255], PartId.EYES);
    c.plot(cx + 2, 11, [255, 255, 255, 255], PartId.EYES);
    return '幽灵';
  }

  if (opts.archetype === 'skeleton') {
    c.rect(cx - 4, 22, 2, 7, boneRamp, PartId.LEFT_LEG);
    c.rect(cx + 2, 22, 2, 7, boneRamp, PartId.RIGHT_LEG);
    c.rect(cx - 5, 14, 2, 7, boneRamp, PartId.LEFT_ARM);
    c.rect(cx - 3, 14, 7, 8, boneRamp, PartId.TORSO);
    c.rect(cx - 2, 16, 5, 1, [40, 36, 52, 255], PartId.TORSO);
    c.rect(cx - 2, 18, 5, 1, [40, 36, 52, 255], PartId.TORSO);
    c.ellipse(cx, 9, 4.2, 4.2, boneRamp, PartId.HEAD);
    c.rect(cx - 2, 8, 2, 2, [24, 20, 32, 255], PartId.EYES);
    c.rect(cx + 1, 8, 2, 2, [24, 20, 32, 255], PartId.EYES);
    c.plot(cx + 2, 8, [255, 72, 90, 255], PartId.EYES);
    c.rect(cx + 4, 14, 2, 7, boneRamp, PartId.RIGHT_ARM);
    drawCharacterWeapon(c, opts.weapon === 'none' ? 'sword' : opts.weapon, cx + 6, 18, metalRamp, accRamp, makeRamp([130, 86, 48, 255]));
    return '骷髅兵';
  }

  if (opts.archetype === 'goblin') {
    const goblinGreen = makeRamp([98, 174, 68, 255]);
    const cloth = makeRamp([136, 84, 52, 255]);
    c.rect(cx - 4, 22, 3, 6, goblinGreen, PartId.LEFT_LEG);
    c.rect(cx + 1, 22, 3, 6, goblinGreen, PartId.RIGHT_LEG);
    c.rect(cx - 6, 15, 2, 6, goblinGreen, PartId.LEFT_ARM);
    c.rect(cx - 4, 15, 8, 8, cloth, PartId.TORSO);
    c.ellipse(cx, 10, 4.2, 3.8, goblinGreen, PartId.HEAD);
    // Pointy ears
    c.line(cx - 4, 9, cx - 7, 7, goblinGreen.base, PartId.HEAD);
    c.line(cx + 4, 9, cx + 7, 7, goblinGreen.base, PartId.HEAD);
    c.plot(cx - 1, 10, [255, 214, 64, 255], PartId.EYES);
    c.plot(cx + 2, 10, [255, 214, 64, 255], PartId.EYES);
    c.rect(cx + 4, 15, 2, 6, goblinGreen, PartId.RIGHT_ARM);
    drawCharacterWeapon(c, opts.weapon === 'none' ? 'dagger' : opts.weapon, cx + 6, 19, metalRamp, accRamp, cloth);
    return '哥布林';
  }

  if (opts.archetype === 'mech') {
    c.rect(cx - 5, 22, 4, 7, metalRamp, PartId.LEFT_LEG);
    c.rect(cx + 2, 22, 4, 7, metalRamp, PartId.RIGHT_LEG);
    c.rect(cx - 8, 14, 3, 8, metalRamp, PartId.LEFT_ARM);
    c.rect(cx - 5, 13, 11, 10, primRamp, PartId.TORSO);
    c.rect(cx - 2, 16, 5, 3, accRamp, PartId.TORSO);
    c.rect(cx - 4, 6, 9, 7, metalRamp, PartId.HEAD);
    c.rect(cx - 2, 8, 6, 2, accRamp, PartId.EYES);
    c.plot(cx + 1, 8, [255, 255, 255, 255], PartId.EYES);
    c.rect(cx + 6, 14, 3, 8, metalRamp, PartId.RIGHT_ARM);
    return '机甲守卫';
  }

  // Dragon
  for (let i = 0; i < 6; i++) {
    c.line(cx - 3, 16, cx - 10, 9 + i, accRamp.base, PartId.ACCESSORY);
    c.line(cx + 3, 16, cx + 10, 9 + i, accRamp.base, PartId.ACCESSORY);
  }
  c.rect(cx - 4, 23, 3, 6, primRamp, PartId.LEFT_LEG);
  c.rect(cx + 2, 23, 3, 6, primRamp, PartId.RIGHT_LEG);
  c.ellipse(cx, 19, 5, 5, primRamp, PartId.TORSO);
  c.rect(cx - 2, 17, 5, 5, accRamp, PartId.TORSO);
  c.ellipse(cx + 1, 10, 4.5, 4, primRamp, PartId.HEAD);
  c.line(cx - 1, 6, cx - 3, 3, accRamp.hi, PartId.HEAD);
  c.line(cx + 2, 6, cx + 4, 3, accRamp.hi, PartId.HEAD);
  c.plot(cx + 3, 9, [255, 232, 92, 255], PartId.EYES);
  return '幼龙';
}

function buildItem(c: CanonicalCanvas, opts: GeneratorOptions, rng: () => number): string {
  const { primary, accent, metal } = pickSchemeBase(opts.colorScheme, rng);
  const primRamp = makeRamp(primary);
  const accRamp = makeRamp(accent);
  const metalRamp = makeRamp(metal);
  const woodRamp = makeRamp([148, 92, 50, 255]);
  const goldRamp = makeRamp([242, 192, 64, 255]);

  if (opts.archetype === 'sword') {
    // Diagonal hero sword
    for (let i = 0; i < 16; i++) {
      const x = 8 + i;
      const y = 23 - i;
      c.plot(x, y, i > 11 ? [255, 255, 255, 255] : metalRamp.hi, PartId.WEAPON);
      c.plot(x + 1, y, metalRamp.base, PartId.WEAPON);
      c.plot(x, y + 1, metalRamp.sh, PartId.WEAPON);
    }
    c.line(9, 17, 14, 22, goldRamp.hi, PartId.WEAPON);
    c.line(6, 25, 10, 21, woodRamp.base, PartId.WEAPON);
    c.rect(5, 24, 2, 2, goldRamp, PartId.WEAPON);
    return '圣剑';
  }

  if (opts.archetype === 'staff') {
    c.line(8, 25, 21, 12, woodRamp.base, PartId.WEAPON);
    c.line(9, 25, 22, 12, woodRamp.sh, PartId.WEAPON);
    c.ellipse(22, 9, 4, 4, accRamp, PartId.WEAPON);
    c.plot(21, 8, [255, 255, 255, 255], PartId.WEAPON);
    return '法杖';
  }

  if (opts.archetype === 'potion') {
    const glass = makeRamp([198, 226, 242, 255]);
    c.rect(14, 6, 4, 3, woodRamp, PartId.ACCESSORY);
    c.rect(13, 9, 6, 3, glass, PartId.TORSO);
    c.ellipse(16, 19, 7, 7, glass, PartId.TORSO);
    c.ellipse(16, 20, 5.5, 5, primRamp, PartId.TORSO);
    c.plot(13, 16, [255, 255, 255, 255], PartId.TORSO);
    c.plot(12, 17, [255, 255, 255, 255], PartId.TORSO);
    return '药水瓶';
  }

  if (opts.archetype === 'shield') {
    c.ellipse(16, 15, 8, 9, metalRamp, PartId.TORSO);
    c.ellipse(16, 15, 6, 7, primRamp, PartId.TORSO);
    c.rect(15, 9, 2, 12, goldRamp, PartId.TORSO);
    c.rect(11, 14, 10, 2, goldRamp, PartId.TORSO);
    return '盾牌';
  }

  if (opts.archetype === 'chest') {
    c.rect(7, 11, 18, 13, woodRamp, PartId.TORSO);
    c.rect(7, 11, 18, 2, goldRamp, PartId.TORSO);
    c.rect(7, 16, 18, 2, goldRamp, PartId.TORSO);
    c.rect(7, 11, 2, 13, goldRamp, PartId.TORSO);
    c.rect(23, 11, 2, 13, goldRamp, PartId.TORSO);
    c.rect(14, 15, 4, 4, goldRamp, PartId.TORSO);
    c.plot(15, 17, [28, 22, 34, 255], PartId.TORSO);
    return '宝箱';
  }

  // Gem
  c.ellipse(16, 16, 7, 9, primRamp, PartId.TORSO);
  c.ellipse(15, 13, 3, 4, accRamp, PartId.TORSO);
  c.plot(13, 11, [255, 255, 255, 255], PartId.TORSO);
  c.plot(14, 11, [255, 255, 255, 255], PartId.TORSO);
  return '宝石';
}

function buildTile(c: CanonicalCanvas, opts: GeneratorOptions, rng: () => number): string {
  if (opts.archetype === 'grass_tile') {
    const grass = makeRamp([82, 166, 72, 255]);
    const flower = makeRamp([246, 212, 86, 255]);
    for (let y = 0; y < 32; y++) {
      for (let x = 0; x < 32; x++) {
        const n = rng();
        const col = n > 0.8 ? grass.hi : n < 0.2 ? grass.sh : grass.base;
        c.plot(x, y, col, PartId.TORSO);
      }
    }
    for (let i = 0; i < 14; i++) {
      const gx = Math.floor(rng() * 32);
      const gy = Math.floor(rng() * 32);
      c.plot(gx, gy, grass.hi, PartId.TORSO);
      c.plot(gx, (gy + 1) % 32, grass.sh, PartId.TORSO);
    }
    for (let i = 0; i < 3; i++) {
      const fx = Math.floor(rng() * 28) + 2;
      const fy = Math.floor(rng() * 28) + 2;
      c.plot(fx, fy, flower.hi, PartId.ACCESSORY);
    }
    return '无缝草地砖';
  }

  if (opts.archetype === 'stone_brick') {
    const stone = makeRamp([116, 126, 148, 255]);
    const mortar: RGBA = [58, 64, 82, 255];
    for (let y = 0; y < 32; y++) {
      for (let x = 0; x < 32; x++) {
        const row = Math.floor(y / 8);
        const offsetX = row % 2 === 0 ? 0 : 8;
        const bx = (x + offsetX) % 16;
        const by = y % 8;
        if (by === 0 || bx === 0) {
          c.plot(x, y, mortar, PartId.TORSO);
        } else if (by === 1 || bx === 1) {
          c.plot(x, y, stone.hi, PartId.TORSO);
        } else if (by === 7 || bx === 15) {
          c.plot(x, y, stone.sh, PartId.TORSO);
        } else {
          c.plot(x, y, rng() > 0.85 ? stone.sh : stone.base, PartId.TORSO);
        }
      }
    }
    return '无缝石砖';
  }

  if (opts.archetype === 'water_tile') {
    const water = makeRamp([36, 148, 214, 255]);
    for (let y = 0; y < 32; y++) {
      for (let x = 0; x < 32; x++) {
        const wave = Math.sin((x + y * 0.5) * 0.4) + Math.cos((y - x * 0.3) * 0.45);
        if (wave > 1.25) c.plot(x, y, [214, 246, 255, 255], PartId.TORSO);
        else if (wave > 0.55) c.plot(x, y, water.hi, PartId.TORSO);
        else if (wave < -0.7) c.plot(x, y, water.sh, PartId.TORSO);
        else c.plot(x, y, water.base, PartId.TORSO);
      }
    }
    return '无缝水面砖';
  }

  if (opts.archetype === 'tree_prop') {
    const wood = makeRamp([128, 82, 52, 255]);
    const leaf = makeRamp([64, 158, 72, 255]);
    c.rect(13, 18, 6, 11, wood, PartId.TORSO);
    c.rect(11, 27, 10, 2, wood, PartId.TORSO);
    c.ellipse(16, 13, 9, 8, leaf, PartId.HEAD);
    c.ellipse(11, 14, 5, 5, leaf, PartId.HEAD);
    c.ellipse(21, 14, 5, 5, leaf, PartId.HEAD);
    c.ellipse(15, 9, 6, 5, leaf, PartId.HEAD);
    return '像素古树';
  }

  // torch_prop
  const wood = makeRamp([128, 82, 52, 255]);
  const metal = makeRamp([116, 126, 144, 255]);
  const flame = makeRamp([252, 132, 34, 255]);
  c.rect(14, 15, 4, 14, wood, PartId.TORSO);
  c.rect(13, 14, 6, 3, metal, PartId.TORSO);
  c.ellipse(16, 10, 4, 5, flame, PartId.HEAD);
  c.ellipse(16, 11, 2.2, 3, makeRamp([254, 224, 82, 255]), PartId.HEAD);
  c.plot(16, 11, [255, 255, 255, 255], PartId.HEAD);
  return '火把道具';
}

function applyPartAwareOutline(
  pixels: Uint8ClampedArray,
  parts: Uint8Array,
  width: number,
  height: number,
  style: OutlineStyle,
): { pixels: Uint8ClampedArray; parts: Uint8Array } {
  if (style === 'none') {
    return { pixels, parts };
  }
  const out = new Uint8ClampedArray(pixels);
  const outParts = new Uint8Array(parts);
  const dirs: Array<[number, number]> = [
    [-1, 0],
    [1, 0],
    [0, -1],
    [0, 1],
  ];

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = y * width + x;
      if (pixels[idx * 4 + 3] > 20) continue;

      let neighborColor: RGBA | null = null;
      let neighborPart = 0;
      for (const [dx, dy] of dirs) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
        const nIdx = ny * width + nx;
        const nc = getPixel(pixels, width, height, nx, ny);
        if (nc[3] > 64) {
          neighborColor = nc;
          neighborPart = parts[nIdx];
          break;
        }
      }

      if (neighborColor) {
        let outline: RGBA;
        if (style === 'tinted') {
          outline = hueShiftShade(neighborColor, 'darker', 34);
          outline[3] = 255;
        } else {
          outline = [24, 20, 37, 255];
        }
        setPixel(out, width, height, x, y, outline);
        outParts[idx] = neighborPart;
      }
    }
  }
  return { pixels: out, parts: outParts };
}

function scaleCanvasToTarget(
  srcPixels: Uint8ClampedArray,
  srcParts: Uint8Array,
  srcW: number,
  srcH: number,
  dstW: number,
  dstH: number,
): { pixels: Uint8ClampedArray; parts: Uint8Array } {
  if (srcW === dstW && srcH === dstH) {
    return {
      pixels: new Uint8ClampedArray(srcPixels),
      parts: new Uint8Array(srcParts),
    };
  }

  const out = createBuffer(dstW, dstH);
  const outParts = new Uint8Array(dstW * dstH);

  // Use priority sampling when downscaling so eyes/weapons are preserved
  const scaleX = srcW / dstW;
  const scaleY = srcH / dstH;

  for (let y = 0; y < dstH; y++) {
    for (let x = 0; x < dstW; x++) {
      if (scaleX <= 1 && scaleY <= 1) {
        const sx = Math.min(srcW - 1, Math.floor((x * srcW) / dstW));
        const sy = Math.min(srcH - 1, Math.floor((y * srcH) / dstH));
        const sIdx = sy * srcW + sx;
        const c = getPixel(srcPixels, srcW, srcH, sx, sy);
        if (c[3] > 0) {
          setPixel(out, dstW, dstH, x, y, c);
          outParts[y * dstW + x] = srcParts[sIdx];
        }
      } else {
        const sx0 = Math.floor(x * scaleX);
        const sx1 = Math.min(srcW - 1, Math.floor((x + 1) * scaleX - 0.01));
        const sy0 = Math.floor(y * scaleY);
        const sy1 = Math.min(srcH - 1, Math.floor((y + 1) * scaleY - 0.01));

        let bestColor: RGBA | null = null;
        let bestPart = 0;
        let bestPriority = -1;

        for (let sy = sy0; sy <= sy1; sy++) {
          for (let sx = sx0; sx <= sx1; sx++) {
            const c = getPixel(srcPixels, srcW, srcH, sx, sy);
            if (c[3] === 0) continue;
            const part = srcParts[sy * srcW + sx];
            const prio =
              part === PartId.EYES
                ? 5
                : part === PartId.WEAPON
                  ? 4
                  : part === PartId.HEAD
                    ? 3
                    : 2;
            if (prio > bestPriority) {
              bestPriority = prio;
              bestColor = c;
              bestPart = part;
            }
          }
        }
        if (bestColor) {
          setPixel(out, dstW, dstH, x, y, bestColor);
          outParts[y * dstW + x] = bestPart;
        }
      }
    }
  }
  return { pixels: out, parts: outParts };
}

export function generateProceduralAsset(opts: GeneratorOptions): GeneratedAsset {
  const rng = createRng(opts.seed);
  const canvas = new CanonicalCanvas(opts.shading);

  let label = '像素素材';
  if (opts.category === 'character') {
    label = buildCharacter(canvas, opts, rng);
  } else if (opts.category === 'monster') {
    label = buildMonster(canvas, opts, rng);
  } else if (opts.category === 'item') {
    label = buildItem(canvas, opts, rng);
  } else {
    label = buildTile(canvas, opts, rng);
  }

  const isSeamlessTile =
    opts.category === 'tile' &&
    (opts.archetype === 'grass_tile' ||
      opts.archetype === 'stone_brick' ||
      opts.archetype === 'water_tile');

  const scaled = scaleCanvasToTarget(
    canvas.pixels,
    canvas.parts,
    canvas.width,
    canvas.height,
    opts.width,
    opts.height,
  );

  const finalized = isSeamlessTile
    ? scaled
    : applyPartAwareOutline(
        scaled.pixels,
        scaled.parts,
        opts.width,
        opts.height,
        opts.outlineStyle,
      );

  // Extract up to 16 unique palette colors from generated asset
  const paletteSet = new Set<string>();
  for (let i = 0; i < finalized.pixels.length; i += 4) {
    if (finalized.pixels[i + 3] < 64) continue;
    const hex = `#${finalized.pixels[i].toString(16).padStart(2, '0')}${finalized.pixels[i + 1].toString(16).padStart(2, '0')}${finalized.pixels[i + 2].toString(16).padStart(2, '0')}`;
    paletteSet.add(hex);
    if (paletteSet.size >= 16) break;
  }

  return {
    pixels: finalized.pixels,
    rigPartMap: finalized.parts,
    name: `${label} #${opts.seed % 1000}`,
    suggestedPalette: [...paletteSet],
    metadata: {
      category: opts.category,
      archetype: opts.archetype,
      facing: opts.facing,
    },
  };
}

export function generateVariants(
  opts: GeneratorOptions,
  count = 4,
): GeneratedAsset[] {
  const out: GeneratedAsset[] = [];
  for (let i = 0; i < count; i++) {
    out.push(
      generateProceduralAsset({
        ...opts,
        seed: opts.seed + i * 101,
      }),
    );
  }
  return out;
}
