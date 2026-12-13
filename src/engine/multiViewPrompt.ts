
function backgroundClause(transparentBg: boolean, edgeTail: string): string {
  if (!transparentBg) {
    return `Unlit flat solid pure white #FFFFFF background, ${edgeTail}.`;
  }
  return (
    `Fully transparent RGBA background (alpha 0): do NOT paint any white, gray, or colored backdrop. ` +
    `Every opening you can see through — holes, hollow interiors, see-through gaps, empty window frames — must also stay fully transparent (alpha 0), never filled with white or any opaque color. ` +
    `Zero drop shadows, ${edgeTail}.`
  );
}

/**
 * Builds an orthographic turnaround prompt for Gemini / OpenAI / SD.
 * Defaults to a 3x2 six-cell grid: 4 side elevations + top + bottom plan views.
 * transparentBg asks models that support RGBA output (Seedream 5.5) to cut the
 * backdrop and see-through cavities to alpha 0 instead of painting white.
 */
export function buildOrthographicMultiViewPrompt(
  userNotes = '',
  paletteHints: string[] = [],
  layout: '2x2' | '3x2' | '1x4' = '3x2',
  transparentBg = false,
): string {
  const extra = userNotes.trim() ? ` Subject details: ${userNotes.trim()}.` : '';

  if (layout === '3x2') {
    const paletteClause =
      paletteHints.length > 0
        ? ` Key reference hex colors to preserve faithfully across all 6 views: ${paletteHints.slice(0, 10).join(', ')}.`
        : '';
    return (
      `Create a high-definition orthographic 3x2 six-cell turnaround sheet of the EXACT character, building, or object from the reference image (NO grid lines, NO text labels, NO borders): ` +
      `Top row, left to right: [1. Front view (pure 0-deg straight-on front elevation) | 2. Right side profile (pure 90-deg right elevation, facing left) | 3. Back view (pure 180-deg straight-on rear elevation)]. ` +
      `Bottom row, left to right: [4. Left side profile (pure 90-deg left elevation, facing right) | 5. Top plan view (90-deg looking straight down; the FRONT facade faces the BOTTOM edge of its cell, BACK faces TOP, LEFT on LEFT, RIGHT on RIGHT) | 6. Bottom plan view (90-deg looking straight up; a 180-deg rotation of the top plan: the FRONT facade faces the TOP edge of its cell, BACK faces BOTTOM, LEFT on RIGHT, RIGHT on LEFT)].${extra} ` +
      `STRICT ORTHOGRAPHIC CONVERSION RULES: Even if the reference image is in 3/4 or isometric perspective, convert ALL 6 cells into pure flat orthographic projections (zero perspective vanishing lines, NO side walls visible in Front or Back views, perfectly horizontal baselines and eaves). ` +
      `Maintain exact identical vertical height and ground baseline across the 4 side views; preserve exact reference colors, material details, and proportions in every cell.${paletteClause} ` +
      backgroundClause(transparentBg, 'sharp edges')
    );
  }

  const paletteClause =
    paletteHints.length > 0
      ? ` Key reference hex colors to preserve faithfully across all 4 views: ${paletteHints.slice(0, 10).join(', ')}.`
      : '';

  if (layout === '1x4') {
    return (
      `Create an orthographic 1x4 turnaround sheet of the EXACT character, building, or object from the reference image, ` +
      `arranged in 4 evenly spaced non-overlapping flat orthographic elevations in STRICT left-to-right order: ` +
      `[1. Front view (0-deg straight-on) | 2. Right side profile (90-deg facing left) | 3. Back view (180-deg straight-on rear) | 4. Left side profile (90-deg facing right)].${extra} ` +
      `STRICT ORTHOGRAPHIC CONVERSION RULES: Even if the reference image is in 3/4 or isometric perspective, flatten EVERY view into a pure 0/90/180/270-degree flat orthographic elevation (NO perspective tilt, NO side walls visible in Front or Back views, horizontal rooflines and ground baseline). ` +
      `Keep exact identical vertical height, roof/head peak, and ground baseline across all 4 views; preserve exact reference colors, textures, and proportions.${paletteClause} ` +
      `Unlit flat solid pure white #FFFFFF background, zero drop shadows, crisp edges with no blur.`
    );
  }

  return (
    `Create a high-definition orthographic 2x2 square turnaround sheet of the EXACT character, building, or object from the reference image (NO grid lines, NO text labels, NO borders): ` +
    `Top-Left: Front view (pure 0-deg straight-on front elevation) | Top-Right: Right side profile (pure 90-deg right elevation, facing left) | Bottom-Left: Back view (pure 180-deg straight-on rear elevation) | Bottom-Right: Left side profile (pure 90-deg left elevation, facing right).${extra} ` +
    `STRICT ORTHOGRAPHIC CONVERSION RULES: Even if the reference image is in 3/4 or isometric perspective, convert ALL 4 quadrants into pure flat orthographic elevations (zero perspective vanishing lines, NO side walls visible in Front or Back views, perfectly horizontal baselines and eaves). ` +
    `Maintain exact identical vertical height and ground baseline across all 4 views; preserve exact reference colors, material details, and proportions.${paletteClause} ` +
    `Unlit flat solid pure white #FFFFFF background, zero drop shadows, sharp edges.`
  );
}

/**
 * Builds a dedicated full-frame orthographic elevation prompt for one specific angle,
 * explicitly flattening any 3/4 or isometric reference into strict 0/90/180/270-deg or Top-Down projection,
 * optionally anchoring to a second Front orthographic reference image.
 */
export function buildSingleOrthographicViewPrompt(
  angle: 'front' | 'right' | 'back' | 'left' | 'top' | 'bottom',
  userNotes = '',
  paletteHints: string[] = [],
  hasAnchorFront = false,
  transparentBg = false,
): string {
  const angleDesc =
    angle === 'front'
      ? 'STRICT 0-degree STRAIGHT-ON FRONT ORTHOGRAPHIC ELEVATION (flattened head-on front facade/body, zero perspective angle, NO side walls visible)'
      : angle === 'right'
        ? 'STRICT 90-degree RIGHT SIDE ORTHOGRAPHIC PROFILE (flattened pure side view facing strictly LEFT, horizontal baseline, zero perspective)'
        : angle === 'back'
          ? 'STRICT 180-degree REAR BACK ORTHOGRAPHIC ELEVATION (looking straight-on at the back facade/cloak/rear details, zero perspective, NO side walls visible)'
          : angle === 'left'
            ? 'STRICT 90-degree LEFT SIDE ORTHOGRAPHIC PROFILE (flattened pure side view facing strictly RIGHT, horizontal baseline, zero perspective)'
            : angle === 'top'
              ? 'STRICT 90-degree TOP-DOWN ORTHOGRAPHIC PLAN VIEW (looking straight down from directly above; the FRONT facade faces the BOTTOM edge of the image, BACK faces TOP, LEFT on LEFT, RIGHT on RIGHT; flat orthographic roof/head plan with zero perspective tilt)'
              : 'STRICT 90-degree BOTTOM-UP ORTHOGRAPHIC PLAN VIEW (looking straight up from directly below; a 180-degree rotation of the top plan: the FRONT facade faces the TOP edge of the image, BACK faces BOTTOM, LEFT on RIGHT, RIGHT on LEFT; flat orthographic footprint plan, soles/underside details, zero perspective tilt)';
  const anchorClause =
    hasAnchorFront && angle !== 'front'
      ? ` MULTI-IMAGE ANCHOR RULE: Image 1 is the original concept reference; Image 2 is the exact straight-on Front orthographic elevation. Match Image 2's EXACT vertical roofline, eave height, window/door level, shoulder/waist/boot heights, and ground baseline.`
      : '';
  const extra = userNotes.trim() ? ` Subject details: ${userNotes.trim()}.` : '';
  const paletteClause =
    paletteHints.length > 0
      ? ` Preserve these exact reference hex colors: ${paletteHints.slice(0, 10).join(', ')}.`
      : '';

  return (
    `Redraw the EXACT character, building, or object from the reference image as a single full-frame ${angleDesc}.${anchorClause}${extra} ` +
    `CRITICAL: Even if the reference image is angled (3/4 or isometric), convert it into a true flat orthographic projection with perfectly horizontal base and parallel vertical edges. ` +
    `Fill ~85% of the canvas cleanly centered with crisp high-definition detail, preserving exact proportions, height, colors, windows/armor/items, and shading style.${paletteClause} ` +
    backgroundClause(transparentBg, 'zero text or borders')
  );
}

