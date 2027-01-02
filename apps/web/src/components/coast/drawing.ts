export const ramp = (a: number, b: number, v: number) => {
  const k = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return k * k * (3 - 2 * k);
};
export function texture(
  w: number,
  h: number,
  paint: (ctx: CanvasRenderingContext2D, w: number, h: number) => void,
) {
  const tex = document.createElement('canvas');
  tex.width = w;
  tex.height = h;
  const ctx = tex.getContext('2d');
  if (!ctx) throw new Error('Canvas unavailable');
  paint(ctx, w, h);
  return tex;
}
