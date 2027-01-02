// The source illustration supplies the colour, brushwork and foam. Project
// only the water onto a moving surface below the lighthouse and the city.
type Point = { x: number; y: number };
type Context = CanvasRenderingContext2D;

export function wavePhase(depth: number, time: number) {
  return 20 / (.27 + depth) + 1.62 * time;
}

// Perspective projection of two crossing swells. Near the shore the orbital
// motion is visible. At the horizon it goes to zero so the skyline stays fixed.
export function seaPoint(x: number, depth: number, seconds: number, height: number): Point {
  const distance = 1 / (.27 + depth);
  const side = x * distance / height;
  const wave = wavePhase(depth, seconds) + 1.36 * side;
  const cross = 12 * distance - side * 2.45 + seconds * 1.11;
  const amplitude = depth * depth * .045;
  const lift = amplitude * (Math.sin(wave) + .48 * Math.sin(cross));
  const advance = amplitude * (.59 * Math.cos(wave) + .34 * Math.cos(cross));
  const drift = amplitude * (.55 * Math.cos(wave) - .58 * Math.cos(cross));
  const perspective = 1 / (1 - advance * .24);
  return { x: (x + height * drift) * perspective, y: (depth - lift) * height * perspective };
}

// Map a small triangular patch of the painting to its three projected vertices.
// The half-pixel overlap avoids pale seams on fractional display scales.
function patch(ctx: Context, source: HTMLImageElement, a: Point, b: Point, c: Point,
  u: number, v: number, du: number, dv: number) {
  const x = b.x - a.x, y = b.y - a.y, z = c.x - a.x, w = c.y - a.y;
  ctx.save();
  ctx.setTransform(x, y, z, w, a.x, a.y);
  const px = .65 / Math.abs(x), py = .65 / Math.abs(w);
  ctx.beginPath();
  ctx.moveTo(-px, -py);
  ctx.lineTo(1 + px + py, -py);
  ctx.lineTo(-px, 1 + px + py);
  ctx.closePath();
  ctx.clip();
  if (du < 0) ctx.scale(-1, -1);
  const sx = du > 0 ? -px : -1 - px - py;
  const sy = dv > 0 ? -py : -1 - py - px;
  const sw = 1 + 2 * px + py, sh = 1 + 2 * py + px;
  ctx.drawImage(source, u + sx * Math.abs(du), v + sy * Math.abs(dv),
    sw * Math.abs(du), sh * Math.abs(dv), sx, sy, sw, sh);
  ctx.restore();
}

export function createSea(full: boolean) {
  const surface = document.createElement('canvas');
  const paint = surface.getContext('2d');
  let previous = -1;
  let lastPan = 0;
  return (ctx: Context, source: HTMLImageElement, time: number, top: number, base: number,
    pan: number, imageWidth: number) => {
    if (!paint || base <= top) return;
    const width = ctx.canvas.width;
    const height = base - top;
    const scale = Math.min(1, (full ? 1600 : 840) / width);
    const w = Math.round(width * scale), h = Math.max(1, Math.round(height * scale));
    if (surface.width !== w || surface.height !== h) {
      surface.width = w;
      surface.height = h;
      previous = -1;
    }
    if (time - previous >= 1 / (full ? 26 : 18) || Math.abs(lastPan - pan) > 1) {
      const nx = Math.min(full ? 32 : 19, Math.max(10, Math.ceil(w / 44)));
      const ny = full ? 12 : 8;
      const dx = w / nx, dy = h / ny;
      const du = width / imageWidth * source.naturalWidth / nx;
      const dv = source.naturalHeight * .368 / ny;
      const left = -pan / imageWidth * source.naturalWidth;
      const horizon = source.naturalHeight * .632;
      paint.clearRect(0, 0, w, h);
      let row: Point[] = [];
      for (let j = 0; j <= ny; j++) {
        const next: Point[] = [];
        for (let i = 0; i <= nx; i++) {
          const point = seaPoint((i - nx / 2) * dx, j / ny, time, h);
          next.push({
            x: i === 0 || i === nx ? i * dx : point.x + w / 2,
            y: j === ny ? dy * j : point.y,
          });
          if (!i || !j) continue;
          const u = left + i * du, v = horizon + j * dv;
          patch(paint, source, row[i-1]!, row[i]!, next[i-1]!, u-du, v-dv, du, dv);
          patch(paint, source, next[i]!, next[i-1]!, row[i]!, u, v, -du, -dv);
        }
        row = next;
      }
      lastPan = pan;
      previous = time;
    }
    ctx.drawImage(surface, 0, top, width, height + 1);
  };
}
