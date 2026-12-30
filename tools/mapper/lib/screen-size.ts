/**
 * @remarks Markers and pins use this so they do not bury small geometry.
 */

// World-space size that covers `pixels` on screen at `distance`, capped so
// far-off markers never outgrow `maxWorld`
export function screenSizedExtent(o: {
  distance: number;
  fovDeg: number;
  viewportHeight: number;
  pixels: number;
  maxWorld: number;
}): number {
  const viewHeight = 2 * o.distance * Math.tan((o.fovDeg * Math.PI) / 360);
  return Math.min(o.maxWorld, (viewHeight * o.pixels) / o.viewportHeight);
}
