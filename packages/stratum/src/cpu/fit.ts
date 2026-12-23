/** Internal size with the window's aspect ratio and the area of `base`×(base·9/16). Width is always a multiple of 4 (SIMD). */
export function fitWithin(base: number, width: number, height: number, maxHeight = 1280): [number, number] {
  const aspect = Math.max(width, 1) / Math.max(height, 1);
  let w = Math.min(Math.sqrt(((base * base * 9) / 16) * aspect), width, 1280);
  if (w / aspect > maxHeight) w = maxHeight * aspect;
  w = Math.max(64, Math.floor(w / 4) * 4);
  return [w, Math.max(36, Math.round(w / aspect))];
}
