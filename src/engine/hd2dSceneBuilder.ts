import * as THREE from 'three';
import type {
  DioramaBiome,
  Hd2dLightingPreset,
  Hd2dPropType,
} from '../types/project';

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Converts a top-down RGBA pixel buffer into a crisp NearestFilter Three.js DataTexture.
 */
export function createSpriteDataTexture(
  pixels: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  isColor = true,
): THREE.DataTexture {
  const copy = new Uint8Array(pixels.length);
  copy.set(pixels);
  const tex = new THREE.DataTexture(copy, width, height, THREE.RGBAFormat);
  tex.flipY = true;
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function buildPixelDataTexture(
  size: number,
  seed: number,
  repeatX: number,
  repeatY: number,
  painter: (x: number, y: number, rng: () => number) => [number, number, number, number?],
): THREE.DataTexture {
  const rng = mulberry32(seed);
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const [r, g, b, a = 255] = painter(x, y, rng);
      const i = (y * size + x) * 4;
      data[i] = Math.max(0, Math.min(255, Math.round(r)));
      data[i + 1] = Math.max(0, Math.min(255, Math.round(g)));
      data[i + 2] = Math.max(0, Math.min(255, Math.round(b)));
      data[i + 3] = Math.max(0, Math.min(255, Math.round(a)));
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.flipY = true;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function makeGrassTex(seed: number, dark = false, repeat = 4): THREE.DataTexture {
  return buildPixelDataTexture(16, seed, repeat, repeat, (x, y, rng) => {
    const n = rng();
    const blade = (x * 3 + y * 5) % 7 === 0 && n > 0.45;
    if (dark) {
      if (blade) return [42, 76, 54];
      return n > 0.72 ? [30, 56, 44] : n < 0.25 ? [24, 44, 36] : [28, 52, 40];
    }
    if (blade) return [96, 152, 72];
    return n > 0.76 ? [76, 128, 60] : n < 0.22 ? [54, 96, 48] : [66, 114, 54];
  });
}

function makeCobbleTex(seed: number, repeatX = 2, repeatY = 2): THREE.DataTexture {
  return buildPixelDataTexture(16, seed, repeatX, repeatY, (x, y, rng) => {
    const mortar = y % 4 === 0 || (x + (Math.floor(y / 4) % 2) * 3) % 6 === 0;
    if (mortar) return [56, 60, 68];
    const shade = (rng() - 0.5) * 24;
    return [112 + shade, 116 + shade, 124 + shade];
  });
}

function makeStoneBrickTex(seed: number, dark = false, repeatX = 2, repeatY = 2): THREE.DataTexture {
  return buildPixelDataTexture(16, seed, repeatX, repeatY, (x, y, rng) => {
    const row = Math.floor(y / 4);
    const mortar = y % 4 === 0 || (x + (row % 2) * 4) % 8 === 0;
    const base = dark ? 52 : 98;
    if (mortar) return [base - 24, base - 22, base - 16];
    const highlight = y % 4 === 1 ? 10 : 0;
    const jitter = (rng() - 0.5) * 14;
    return [base + highlight + jitter, base + highlight + jitter + 2, base + highlight + jitter + 8];
  });
}

function makeWoodPlankTex(seed: number, repeatX = 1, repeatY = 1): THREE.DataTexture {
  return buildPixelDataTexture(16, seed, repeatX, repeatY, (x, y, rng) => {
    if (y % 4 === 0) return [64, 40, 24];
    const grain = ((x + y * 2) % 5 === 0 ? -8 : 0) + (rng() - 0.5) * 12;
    return [126 + grain, 82 + grain * 0.7, 48 + grain * 0.5];
  });
}

function makeRoofShingleTex(seed: number, tint: 'terracotta' | 'slate' = 'terracotta'): THREE.DataTexture {
  return buildPixelDataTexture(16, seed, 2, 2, (x, y, rng) => {
    const row = Math.floor(y / 4);
    const seam = y % 4 === 0 || (x + (row % 2) * 2) % 4 === 0;
    const n = (rng() - 0.5) * 16;
    if (tint === 'slate') {
      if (seam) return [40, 48, 66];
      return [72 + n, 86 + n, 114 + n];
    }
    if (seam) return [84, 34, 28];
    return [154 + n, 68 + n * 0.6, 52 + n * 0.5];
  });
}

function makeBarkTex(seed: number): THREE.DataTexture {
  return buildPixelDataTexture(16, seed, 1, 2, (x, _y, rng) => {
    const ridge = x % 3 === 0 ? -14 : 6;
    const j = (rng() - 0.5) * 10;
    return [84 + ridge + j, 58 + ridge * 0.8 + j * 0.7, 38 + ridge * 0.5];
  });
}

function makeFoliageTex(seed: number, dark = false): THREE.DataTexture {
  return buildPixelDataTexture(16, seed, 1, 1, (_x, y, rng) => {
    const topBias = y < 6 ? 14 : y > 11 ? -14 : 0;
    const j = (rng() - 0.5) * 20;
    if (dark) {
      return [28 + topBias * 0.5 + j, 74 + topBias + j, 56 + topBias * 0.5 + j];
    }
    return [46 + topBias * 0.6 + j, 122 + topBias + j, 52 + topBias * 0.5 + j];
  });
}

function makeWindowGlowTex(seed: number): THREE.DataTexture {
  return buildPixelDataTexture(16, seed, 1, 1, (x, y) => {
    const frame = x < 2 || x > 13 || y < 2 || y > 13 || x === 7 || x === 8 || y === 7 || y === 8;
    if (frame) return [64, 42, 26];
    const centerGlow = Math.abs(x - 7.5) < 4 && Math.abs(y - 7.5) < 4;
    return centerGlow ? [255, 228, 138] : [245, 176, 72];
  });
}

function makeWaterTex(seed: number): THREE.DataTexture {
  return buildPixelDataTexture(16, seed, 3, 3, (x, y, rng) => {
    const ripple = (x + y * 2) % 7 === 0 && rng() > 0.35;
    if (ripple) return [124, 198, 232];
    const j = (rng() - 0.5) * 14;
    return [34 + j * 0.4, 88 + j * 0.7, 134 + j];
  });
}

function makeDungeonFloorTex(seed: number): THREE.DataTexture {
  return buildPixelDataTexture(16, seed, 4, 4, (x, y, rng) => {
    const border = x === 0 || y === 0 || x === 8 || y === 8;
    if (border) return [28, 30, 38];
    const j = (rng() - 0.5) * 12;
    return [58 + j, 62 + j, 74 + j];
  });
}

function createPixelBox(
  name: string,
  w: number,
  h: number,
  d: number,
  x: number,
  y: number,
  z: number,
  mat: THREE.Material,
): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  mesh.name = name;
  mesh.position.set(x, y, z);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

function buildStylizedTree(seed: number, scale = 1, dark = false): THREE.Group {
  const rng = mulberry32(seed);
  const g = new THREE.Group();
  g.name = 'pixel_tree';

  const barkMat = new THREE.MeshStandardMaterial({
    map: makeBarkTex(seed + 1),
    roughness: 0.9,
  });
  const leafMat = new THREE.MeshStandardMaterial({
    map: makeFoliageTex(seed + 2, dark),
    roughness: 0.85,
  });

  const trunkH = (1.1 + rng() * 0.35) * scale;
  const trunk = createPixelBox('tree_trunk', 0.34 * scale, trunkH, 0.34 * scale, 0, trunkH * 0.5, 0, barkMat);
  g.add(trunk);

  const tier1 = createPixelBox(
    'tree_canopy_1',
    1.35 * scale,
    0.72 * scale,
    1.35 * scale,
    0,
    trunkH + 0.25 * scale,
    0,
    leafMat,
  );
  const tier2 = createPixelBox(
    'tree_canopy_2',
    1.02 * scale,
    0.64 * scale,
    1.02 * scale,
    0.05 * scale,
    trunkH + 0.72 * scale,
    -0.04 * scale,
    leafMat,
  );
  const tier3 = createPixelBox(
    'tree_canopy_3',
    0.62 * scale,
    0.48 * scale,
    0.62 * scale,
    0,
    trunkH + 1.12 * scale,
    0,
    leafMat,
  );
  g.add(tier1, tier2, tier3);
  return g;
}

function buildStreetLantern(
  seed: number,
  height = 1.9,
): { group: THREE.Group; bulbMesh: THREE.Mesh; pointLight: THREE.PointLight } {
  const g = new THREE.Group();
  g.name = 'street_lantern';

  const ironMat = new THREE.MeshStandardMaterial({
    color: 0x262b36,
    roughness: 0.55,
    metalness: 0.45,
  });
  const stoneMat = new THREE.MeshStandardMaterial({
    map: makeStoneBrickTex(seed + 3, true, 1, 1),
    roughness: 0.85,
  });
  const bulbMat = new THREE.MeshStandardMaterial({
    color: 0xffdf85,
    emissive: new THREE.Color(0xff9f2e),
    emissiveIntensity: 2.2,
    roughness: 0.3,
  });

  g.add(createPixelBox('lantern_base', 0.36, 0.24, 0.36, 0, 0.12, 0, stoneMat));
  g.add(createPixelBox('lantern_pole', 0.11, height, 0.11, 0, 0.24 + height * 0.5, 0, ironMat));
  g.add(createPixelBox('lantern_arm', 0.36, 0.08, 0.1, 0.14, 0.24 + height, 0, ironMat));
  g.add(createPixelBox('lantern_cap', 0.3, 0.08, 0.3, 0.26, 0.18 + height, 0, ironMat));

  const bulbMesh = createPixelBox('lantern_bulb', 0.2, 0.24, 0.2, 0.26, 0.02 + height, 0, bulbMat);
  bulbMesh.castShadow = false;
  g.add(bulbMesh);

  const pointLight = new THREE.PointLight(0xffaa44, 2.4, 7.5, 1.5);
  pointLight.position.set(0.26, 0.02 + height, 0);
  g.add(pointLight);

  return { group: g, bulbMesh, pointLight };
}

/**
 * Generates standalone procedural pixel-textured HD-2D 3D architecture & props.
 */
export function buildHd2dPropGroup(propType: Hd2dPropType, seed: number): THREE.Group {
  const group = new THREE.Group();
  group.name = `hd2d_prop_${propType}`;

  const stoneMat = new THREE.MeshStandardMaterial({
    map: makeStoneBrickTex(seed + 10, false, 2, 1),
    roughness: 0.85,
  });
  const darkStoneMat = new THREE.MeshStandardMaterial({
    map: makeStoneBrickTex(seed + 11, true, 2, 1),
    roughness: 0.88,
  });
  const woodMat = new THREE.MeshStandardMaterial({
    map: makeWoodPlankTex(seed + 12, 2, 2),
    roughness: 0.82,
  });
  const plasterMat = new THREE.MeshStandardMaterial({
    color: 0xe6dcc8,
    roughness: 0.9,
  });
  const windowMat = new THREE.MeshStandardMaterial({
    map: makeWindowGlowTex(seed + 13),
    emissive: new THREE.Color(0xffa938),
    emissiveMap: makeWindowGlowTex(seed + 13),
    emissiveIntensity: 0.9,
    roughness: 0.4,
  });

  if (propType === 'cottage') {
    const roofMat = new THREE.MeshStandardMaterial({
      map: makeRoofShingleTex(seed + 14, 'terracotta'),
      roughness: 0.78,
    });
    // Stone foundation
    group.add(createPixelBox('cottage_foundation', 2.8, 0.36, 2.3, 0, 0.18, 0, stoneMat));
    // Plaster body
    group.add(createPixelBox('cottage_body', 2.52, 1.35, 2.02, 0, 0.36 + 0.675, 0, plasterMat));
    // Timber corner posts & beams
    for (const sx of [-1.24, 1.24]) {
      for (const sz of [-0.99, 0.99]) {
        group.add(createPixelBox('cottage_post', 0.16, 1.38, 0.16, sx, 1.05, sz, woodMat));
      }
    }
    group.add(createPixelBox('cottage_beam_front', 2.66, 0.14, 0.12, 0, 1.68, 1.02, woodMat));
    group.add(createPixelBox('cottage_beam_back', 2.66, 0.14, 0.12, 0, 1.68, -1.02, woodMat));

    // Pitched roof slopes
    const slopeGeo = new THREE.BoxGeometry(3.05, 0.18, 1.48);
    const roofLeft = new THREE.Mesh(slopeGeo, roofMat);
    roofLeft.name = 'cottage_roof_front';
    roofLeft.position.set(0, 2.04, 0.56);
    roofLeft.rotation.x = Math.PI * 0.21;
    roofLeft.castShadow = true;
    roofLeft.receiveShadow = true;

    const roofRight = new THREE.Mesh(slopeGeo.clone(), roofMat);
    roofRight.name = 'cottage_roof_back';
    roofRight.position.set(0, 2.04, -0.56);
    roofRight.rotation.x = -Math.PI * 0.21;
    roofRight.castShadow = true;
    roofRight.receiveShadow = true;

    group.add(roofLeft, roofRight);
    group.add(createPixelBox('cottage_ridge', 3.12, 0.18, 0.24, 0, 2.36, 0, woodMat));

    // Chimney
    group.add(createPixelBox('cottage_chimney', 0.42, 1.3, 0.42, 0.85, 2.25, -0.42, darkStoneMat));

    // Door & glowing pixel windows
    group.add(createPixelBox('cottage_door', 0.54, 0.94, 0.12, -0.45, 0.83, 1.02, woodMat));
    group.add(createPixelBox('cottage_win_front', 0.52, 0.48, 0.1, 0.55, 1.1, 1.02, windowMat));
    group.add(createPixelBox('cottage_win_side_r', 0.1, 0.48, 0.52, 1.27, 1.1, 0, windowMat));
    group.add(createPixelBox('cottage_win_side_l', 0.1, 0.48, 0.52, -1.27, 1.1, 0, windowMat));

    // Step & barrel prop
    group.add(createPixelBox('cottage_step', 0.72, 0.16, 0.4, -0.45, 0.08, 1.26, darkStoneMat));
    group.add(createPixelBox('cottage_barrel', 0.36, 0.46, 0.36, 1.08, 0.23, 1.24, woodMat));
  } else if (propType === 'shrine') {
    const cobbleMat = new THREE.MeshStandardMaterial({
      map: makeCobbleTex(seed + 20, 2, 2),
      roughness: 0.85,
    });
    group.add(createPixelBox('shrine_tier_1', 3.0, 0.22, 3.0, 0, 0.11, 0, cobbleMat));
    group.add(createPixelBox('shrine_tier_2', 2.35, 0.22, 2.35, 0, 0.33, 0, stoneMat));
    group.add(createPixelBox('shrine_tier_3', 1.65, 0.22, 1.65, 0, 0.55, 0, darkStoneMat));

    for (const sx of [-1.0, 1.0]) {
      for (const sz of [-1.0, 1.0]) {
        group.add(createPixelBox('shrine_pillar_base', 0.34, 0.18, 0.34, sx, 0.31, sz, darkStoneMat));
        group.add(createPixelBox('shrine_pillar_shaft', 0.24, 1.45, 0.24, sx, 1.12, sz, stoneMat));
        group.add(createPixelBox('shrine_pillar_cap', 0.36, 0.16, 0.36, sx, 1.92, sz, darkStoneMat));
      }
    }

    group.add(createPixelBox('shrine_altar', 0.74, 0.62, 0.56, 0, 0.97, 0, stoneMat));
    group.add(createPixelBox('shrine_altar_top', 0.86, 0.12, 0.68, 0, 1.32, 0, darkStoneMat));

    const crystalMat = new THREE.MeshStandardMaterial({
      color: 0x5eead4,
      emissive: new THREE.Color(0x14b8a6),
      emissiveIntensity: 1.8,
      roughness: 0.2,
      metalness: 0.15,
    });
    const crystal = new THREE.Mesh(new THREE.OctahedronGeometry(0.32, 0), crystalMat);
    crystal.name = 'shrine_crystal';
    crystal.position.set(0, 1.86, 0);
    crystal.userData.floatCrystal = true;
    crystal.castShadow = true;
    group.add(crystal);
  } else if (propType === 'watchtower') {
    const roofMat = new THREE.MeshStandardMaterial({
      map: makeRoofShingleTex(seed + 30, 'slate'),
      roughness: 0.78,
    });
    const bannerMat = new THREE.MeshStandardMaterial({
      color: 0xdc2626,
      roughness: 0.75,
    });

    group.add(createPixelBox('tower_base', 1.85, 0.4, 1.85, 0, 0.2, 0, darkStoneMat));
    group.add(createPixelBox('tower_shaft', 1.52, 2.25, 1.52, 0, 1.52, 0, stoneMat));
    group.add(createPixelBox('tower_deck', 1.98, 0.24, 1.98, 0, 2.74, 0, woodMat));

    // Merlons
    const merlonOffsets: [number, number][] = [
      [-0.86, -0.86],
      [0, -0.86],
      [0.86, -0.86],
      [-0.86, 0.86],
      [0, 0.86],
      [0.86, 0.86],
      [-0.86, 0],
      [0.86, 0],
    ];
    for (const [mx, mz] of merlonOffsets) {
      group.add(createPixelBox('tower_merlon', 0.3, 0.34, 0.3, mx, 3.03, mz, darkStoneMat));
    }

    // Top turret box + pitched slate cap
    group.add(createPixelBox('tower_turret', 1.05, 0.72, 1.05, 0, 3.22, 0, woodMat));
    const cap = new THREE.Mesh(new THREE.ConeGeometry(0.95, 0.9, 4), roofMat);
    cap.name = 'tower_roof';
    cap.position.set(0, 4.02, 0);
    cap.rotation.y = Math.PI / 4;
    cap.castShadow = true;
    cap.receiveShadow = true;
    group.add(cap);

    // Door, arrow slit & banner
    group.add(createPixelBox('tower_door', 0.48, 0.84, 0.12, 0, 0.82, 0.77, woodMat));
    group.add(createPixelBox('tower_window', 0.24, 0.44, 0.1, 0, 1.95, 0.77, windowMat));
    group.add(createPixelBox('tower_banner', 0.42, 0.75, 0.06, 0, 2.24, 0.98, bannerMat));
  } else if (propType === 'lantern_tree') {
    const cobbleMat = new THREE.MeshStandardMaterial({
      map: makeCobbleTex(seed + 40, 2, 2),
      roughness: 0.88,
    });
    const grassMat = new THREE.MeshStandardMaterial({
      map: makeGrassTex(seed + 41, false, 2),
      roughness: 0.92,
    });
    group.add(createPixelBox('grove_base_grass', 3.0, 0.2, 2.4, 0, 0.1, 0, grassMat));
    group.add(createPixelBox('grove_path', 1.15, 0.22, 2.42, 0.65, 0.11, 0, cobbleMat));

    const tree = buildStylizedTree(seed + 42, 1.25, false);
    tree.position.set(-0.55, 0.2, -0.15);
    group.add(tree);

    const { group: lantern } = buildStreetLantern(seed + 43, 1.65);
    lantern.position.set(0.85, 0.2, 0.25);
    lantern.rotation.y = Math.PI;
    group.add(lantern);

    group.add(createPixelBox('grove_bench', 0.8, 0.22, 0.34, -0.35, 0.31, 0.72, woodMat));
  } else {
    // stone_bridge
    const cobbleMat = new THREE.MeshStandardMaterial({
      map: makeCobbleTex(seed + 50, 2, 2),
      roughness: 0.85,
    });
    const grassMat = new THREE.MeshStandardMaterial({
      map: makeGrassTex(seed + 51, false, 2),
      roughness: 0.9,
    });
    const waterMat = new THREE.MeshStandardMaterial({
      map: makeWaterTex(seed + 52),
      roughness: 0.22,
      metalness: 0.15,
    });

    // Water channel & mossy banks
    group.add(createPixelBox('bridge_water', 1.8, 0.12, 3.2, 0, 0.06, 0, waterMat));
    group.add(createPixelBox('bridge_bank_l', 1.1, 0.38, 3.2, -1.45, 0.19, 0, grassMat));
    group.add(createPixelBox('bridge_bank_r', 1.1, 0.38, 3.2, 1.45, 0.19, 0, grassMat));

    // Stepped arched bridge deck
    group.add(createPixelBox('bridge_step_l', 0.85, 0.22, 1.5, -1.12, 0.48, 0, cobbleMat));
    group.add(createPixelBox('bridge_step_r', 0.85, 0.22, 1.5, 1.12, 0.48, 0, cobbleMat));
    group.add(createPixelBox('bridge_arch_mid', 1.65, 0.26, 1.5, 0, 0.66, 0, cobbleMat));

    // Bridge side parapets & corner posts
    for (const sz of [-0.68, 0.68]) {
      group.add(createPixelBox('bridge_rail', 2.4, 0.3, 0.14, 0, 0.92, sz, stoneMat));
      for (const sx of [-1.25, 1.25]) {
        group.add(createPixelBox('bridge_post', 0.24, 0.56, 0.24, sx, 0.82, sz, darkStoneMat));
      }
    }
  }

  return group;
}

export interface DioramaStageResult {
  group: THREE.Group;
  flickeringLights: Array<{ light: THREE.PointLight; baseIntensity: number; phase: number }>;
  particles: THREE.Points;
  waterMesh?: THREE.Mesh;
}

/**
 * Builds an atmospheric miniature HD-2D diorama stage centered around (0, 0, 0)
 * where the user's live animated 2D character sprite stands.
 */
export function buildHd2dDioramaStage(
  biome: DioramaBiome,
  seed: number,
): DioramaStageResult {
  const rng = mulberry32(seed);
  const group = new THREE.Group();
  group.name = `hd2d_diorama_${biome}`;
  const flickeringLights: Array<{ light: THREE.PointLight; baseIntensity: number; phase: number }> = [];
  let waterMesh: THREE.Mesh | undefined;

  if (biome === 'forest') {
    const grassMat = new THREE.MeshStandardMaterial({
      map: makeGrassTex(seed + 1, false, 5),
      roughness: 0.92,
    });
    const soilMat = new THREE.MeshStandardMaterial({
      color: 0x3b2c22,
      roughness: 0.95,
    });
    const cobbleMat = new THREE.MeshStandardMaterial({
      map: makeCobbleTex(seed + 2, 4, 1),
      roughness: 0.86,
    });
    const stoneMat = new THREE.MeshStandardMaterial({
      map: makeStoneBrickTex(seed + 3, false, 2, 1),
      roughness: 0.85,
    });

    group.add(createPixelBox('diorama_earth_slab', 9.2, 0.55, 8.2, 0, -0.32, 0, soilMat));
    group.add(createPixelBox('diorama_grass_top', 9.2, 0.1, 8.2, 0, -0.05, 0, grassMat));
    group.add(createPixelBox('diorama_road', 9.24, 0.08, 1.65, 0, -0.02, 0.15, cobbleMat));

    const treePositions: [number, number, number][] = [
      [-3.1, -2.3, 1.15],
      [-1.5, -2.9, 0.95],
      [2.2, -2.6, 1.2],
      [3.4, -1.5, 0.9],
      [-3.5, 1.9, 1.0],
    ];
    treePositions.forEach(([tx, tz, ts], i) => {
      const tree = buildStylizedTree(seed + 100 + i * 7, ts, false);
      tree.position.set(tx, 0, tz);
      group.add(tree);
    });

    // Ruined stone wall + signpost
    group.add(createPixelBox('forest_ruin_wall', 1.8, 0.85, 0.35, -0.2, 0.42, -2.35, stoneMat));
    group.add(createPixelBox('forest_ruin_pillar', 0.44, 1.35, 0.44, 0.85, 0.67, -2.35, stoneMat));

    const lantern = buildStreetLantern(seed + 50, 1.75);
    lantern.group.position.set(1.55, 0, -0.85);
    lantern.group.rotation.y = -Math.PI * 0.65;
    group.add(lantern.group);
    flickeringLights.push({
      light: lantern.pointLight,
      baseIntensity: 2.3,
      phase: rng() * Math.PI * 2,
    });
  } else if (biome === 'dungeon') {
    const floorMat = new THREE.MeshStandardMaterial({
      map: makeDungeonFloorTex(seed + 1),
      roughness: 0.84,
    });
    const wallMat = new THREE.MeshStandardMaterial({
      map: makeStoneBrickTex(seed + 2, true, 3, 2),
      roughness: 0.88,
    });
    const darkStoneMat = new THREE.MeshStandardMaterial({
      map: makeStoneBrickTex(seed + 3, true, 1, 2),
      roughness: 0.85,
    });
    const woodMat = new THREE.MeshStandardMaterial({
      map: makeWoodPlankTex(seed + 4, 1, 1),
      roughness: 0.8,
    });
    const goldMat = new THREE.MeshStandardMaterial({
      color: 0xeab308,
      roughness: 0.35,
      metalness: 0.65,
    });

    group.add(createPixelBox('dungeon_slab', 8.8, 0.5, 7.6, 0, -0.25, 0, floorMat));
    group.add(createPixelBox('dungeon_back_wall', 8.8, 3.2, 0.55, 0, 1.6, -3.52, wallMat));
    group.add(createPixelBox('dungeon_left_wall', 0.55, 3.2, 7.6, -4.12, 1.6, 0, wallMat));

    // Carved pillars
    const pillars: [number, number][] = [
      [-2.5, -2.1],
      [2.5, -2.1],
      [-2.5, 1.4],
      [2.5, 1.4],
    ];
    for (const [px, pz] of pillars) {
      group.add(createPixelBox('dungeon_pillar_base', 0.62, 0.25, 0.62, px, 0.125, pz, darkStoneMat));
      group.add(createPixelBox('dungeon_pillar', 0.46, 2.7, 0.46, px, 1.6, pz, wallMat));
      group.add(createPixelBox('dungeon_pillar_cap', 0.62, 0.22, 0.62, px, 3.05, pz, darkStoneMat));
    }

    // Treasure chest prop
    group.add(createPixelBox('dungeon_chest', 0.72, 0.45, 0.48, 1.75, 0.225, -1.6, woodMat));
    group.add(createPixelBox('dungeon_chest_band', 0.76, 0.1, 0.52, 1.75, 0.32, -1.6, goldMat));

    // Flickering torches
    const torchPositions: [number, number, number][] = [
      [-1.4, 1.65, -3.12],
      [1.4, 1.65, -3.12],
    ];
    torchPositions.forEach(([tx, ty, tz], i) => {
      group.add(createPixelBox('torch_handle', 0.1, 0.42, 0.1, tx, ty - 0.15, tz, woodMat));
      const flameMat = new THREE.MeshStandardMaterial({
        color: 0xffb74d,
        emissive: new THREE.Color(0xff6b1a),
        emissiveIntensity: 2.6,
        roughness: 0.3,
      });
      const flame = createPixelBox('torch_flame', 0.18, 0.22, 0.18, tx, ty + 0.14, tz, flameMat);
      flame.castShadow = false;
      group.add(flame);

      const light = new THREE.PointLight(0xff7b29, 2.8, 8.5, 1.4);
      light.position.set(tx, ty + 0.2, tz + 0.25);
      group.add(light);
      flickeringLights.push({
        light,
        baseIntensity: 2.8,
        phase: i * 1.9 + rng(),
      });
    });
  } else {
    // moonbridge
    const waterMat = new THREE.MeshStandardMaterial({
      map: makeWaterTex(seed + 1),
      roughness: 0.2,
      metalness: 0.18,
    });
    const cobbleMat = new THREE.MeshStandardMaterial({
      map: makeCobbleTex(seed + 2, 3, 2),
      roughness: 0.85,
    });
    const darkGrassMat = new THREE.MeshStandardMaterial({
      map: makeGrassTex(seed + 3, true, 3),
      roughness: 0.92,
    });
    const stoneMat = new THREE.MeshStandardMaterial({
      map: makeStoneBrickTex(seed + 4, false, 2, 1),
      roughness: 0.85,
    });

    waterMesh = createPixelBox('moonbridge_water', 9.4, 0.2, 8.2, 0, -0.35, 0, waterMat);
    waterMesh.castShadow = false;
    group.add(waterMesh);

    group.add(createPixelBox('moon_bank_l', 2.4, 0.38, 8.2, -3.5, -0.19, 0, darkGrassMat));
    group.add(createPixelBox('moon_bank_r', 2.4, 0.38, 8.2, 3.5, -0.19, 0, darkGrassMat));

    // Walkable stone bridge centered at y = 0
    group.add(createPixelBox('moon_bridge_deck', 5.2, 0.28, 2.4, 0, -0.14, 0, cobbleMat));
    group.add(createPixelBox('moon_bridge_approach_l', 2.2, 0.18, 2.4, -3.4, -0.09, 0, cobbleMat));
    group.add(createPixelBox('moon_bridge_approach_r', 2.2, 0.18, 2.4, 3.4, -0.09, 0, cobbleMat));

    for (const sz of [-1.1, 1.1]) {
      group.add(createPixelBox('moon_parapet', 4.8, 0.34, 0.18, 0, 0.17, sz, stoneMat));
    }

    const lanternL = buildStreetLantern(seed + 21, 1.55);
    lanternL.group.position.set(-2.1, 0, -1.05);
    group.add(lanternL.group);
    flickeringLights.push({ light: lanternL.pointLight, baseIntensity: 2.1, phase: 0.3 });

    const lanternR = buildStreetLantern(seed + 22, 1.55);
    lanternR.group.position.set(2.1, 0, -1.05);
    lanternR.group.rotation.y = Math.PI;
    group.add(lanternR.group);
    flickeringLights.push({ light: lanternR.pointLight, baseIntensity: 2.1, phase: 2.4 });

    const pineL = buildStylizedTree(seed + 30, 1.1, true);
    pineL.position.set(-3.4, 0, -2.2);
    const pineR = buildStylizedTree(seed + 31, 1.25, true);
    pineR.position.set(3.5, 0, -2.5);
    group.add(pineL, pineR);
  }

  // Atmospheric HD-2D floating fireflies / embers
  const count = 42;
  const pPos = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    pPos[i * 3] = (rng() - 0.5) * 7.5;
    pPos[i * 3 + 1] = 0.35 + rng() * 2.4;
    pPos[i * 3 + 2] = (rng() - 0.5) * 6.0;
  }
  const pGeo = new THREE.BufferGeometry();
  pGeo.setAttribute('position', new THREE.BufferAttribute(pPos, 3));
  const pColor =
    biome === 'dungeon' ? 0xff8a3d : biome === 'moonbridge' ? 0x7dd3fc : 0xfde047;
  const pMat = new THREE.PointsMaterial({
    color: pColor,
    size: 0.085,
    transparent: true,
    opacity: 0.82,
    depthWrite: false,
  });
  const particles = new THREE.Points(pGeo, pMat);
  particles.name = 'diorama_particles';
  group.add(particles);

  return { group, flickeringLights, particles, waterMesh };
}

export interface LightingPresetConfig {
  bgHex: number;
  fogHex: number;
  hemiSky: number;
  hemiGround: number;
  hemiIntensity: number;
  sunColor: number;
  rimColor: number;
  rimIntensity: number;
  lanternColor: number;
}

export function getLightingPresetConfig(preset: Hd2dLightingPreset): LightingPresetConfig {
  switch (preset) {
    case 'torch_night':
      return {
        bgHex: 0x090c14,
        fogHex: 0x0b101b,
        hemiSky: 0x3b4d7a,
        hemiGround: 0x1a120e,
        hemiIntensity: 0.45,
        sunColor: 0x93c5fd,
        rimColor: 0xff8c42,
        rimIntensity: 0.85,
        lanternColor: 0xff9436,
      };
    case 'misty_dawn':
      return {
        bgHex: 0x141e2c,
        fogHex: 0x1b2838,
        hemiSky: 0x93c5fd,
        hemiGround: 0x283630,
        hemiIntensity: 0.72,
        sunColor: 0xfde68a,
        rimColor: 0x67e8f9,
        rimIntensity: 0.65,
        lanternColor: 0xffc66d,
      };
    case 'studio':
      return {
        bgHex: 0x131722,
        fogHex: 0x131722,
        hemiSky: 0xffffff,
        hemiGround: 0x334155,
        hemiIntensity: 0.95,
        sunColor: 0xffffff,
        rimColor: 0x94a3b8,
        rimIntensity: 0.7,
        lanternColor: 0xffe4a0,
      };
    case 'golden_hour':
    default:
      return {
        bgHex: 0x14121d,
        fogHex: 0x1d1826,
        hemiSky: 0xfef3c7,
        hemiGround: 0x2d2236,
        hemiIntensity: 0.65,
        sunColor: 0xffcf7d,
        rimColor: 0x7dd3fc,
        rimIntensity: 0.75,
        lanternColor: 0xffa63d,
      };
  }
}

/**
 * Safely disposes all geometries, materials, and textures under a Three.js Object3D.
 */
export function disposeObject3D(root: THREE.Object3D): void {
  const seenTextures = new Set<THREE.Texture>();
  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh || obj instanceof THREE.Points) {
      obj.geometry.dispose();
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const mat of mats) {
        if (!mat) continue;
        const std = mat as THREE.MeshStandardMaterial;
        for (const tex of [std.map, std.normalMap, std.emissiveMap]) {
          if (tex && !seenTextures.has(tex)) {
            seenTextures.add(tex);
            tex.dispose();
          }
        }
        mat.dispose();
      }
    }
  });
}
