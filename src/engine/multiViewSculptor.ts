// Public facade for the six-view turnaround pipeline. Implementation lives in the
// focused modules below so each stage can be read, tested and replaced on its own.
export {
  buildOrthographicMultiViewPrompt,
  buildSingleOrthographicViewPrompt,
} from './multiViewPrompt';
export { buildFrontDepthMapPrompt, normalizeFrontDepthToFrontMask } from './depthMap';
export {
  alignFourViewsUniformHeight,
  normalizeSingleViewToSquare,
  sliceOrthographicViews,
  synthesizeFallbackFourViews,
  type RawViewInput,
} from './viewSheet';
export { buildVisualHullVoxelGeometry, type MultiViewVoxelResult } from './visualHull';
