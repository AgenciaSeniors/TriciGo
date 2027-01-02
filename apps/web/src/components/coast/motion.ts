import { texture, ramp } from './drawing';
import { drawRiders, seatPassengers } from './riders';
const { PI, sin, cos, max, min, abs } = Math;
export function phoneAt(time: number) {
  const u = time % 13.4;
  const reveal = ramp(2.68, 3.27, u) * ramp(13.36, 12.8, u);
  return { u, reveal, page: reveal > 0.5 ? 1 : 0 };
}
// The projected tyre radius is 99 pixels on the 1050 px design grid.
export function poseAt(time: number, span: number) {
  const travel = span * (time * 0.56 + 0.034 * sin(time * 1.51));
  const offset = span * (-0.135 * (1 - ramp(0, 1.82, time)) + 0.013 * sin(time * 1.34) + 0.008 * sin(time * 0.78));
  return { travel, offset, angle: ((travel + offset) * 1050) / (span * 99) };
}
export function createCoast(art: HTMLElement, lite: boolean) {
  const [sea, wall, source] = art.querySelectorAll<HTMLImageElement>('img[data-layer]');
  const [bg, front] = art.querySelectorAll('canvas');
  const water = bg.getContext('2d')!,
    g = front.getContext('2d')!;
  if (!water || !g) throw new Error('Canvas unavailable');
  const phone = art.querySelector('button')!;
  const selection = phone.querySelector<HTMLElement>('[data-selection]')!,
    track = phone.querySelector('path')!,
    fare = phone.querySelector('rect')!,
    pulse = phone.querySelector<HTMLElement>('[data-pulse]')!;
  const bike = texture(1050, 700, (c) => c.drawImage(source, 0, 0, 1050, 700));
  let W = 0,
    H = 0,
    D = 1,
    compact = false,
    span = 0,
    foot = 0,
    shore = 0,
    horizon = 0,
    skyWidth = 0,
    skyX = 0;
  const parts = new Map<HTMLCanvasElement, HTMLCanvasElement>();
  const level = (tex: HTMLCanvasElement) => parts.get(tex) || tex;
  const passengers = seatPassengers(bike, (tex) => parts.set(tex, tex));
  const split = Math.round(sea.naturalHeight * 0.615);
  const road = texture(800, 244, (ctx, w, h) => {
    ctx.drawImage(wall, 0, 23, wall.naturalWidth, wall.naturalHeight - 23, 0, 0, 850, h);
    // Feather the join with the original leading edge.
    const strip = texture(50, h, (c) => {
      c.drawImage(
        wall,
        (wall.naturalWidth * 800) / 850,
        23,
        (wall.naturalWidth * 50) / 850,
        wall.naturalHeight - 23,
        0,
        0,
        50,
        h,
      );
      c.globalCompositeOperation = 'destination-in';
      const a = c.createLinearGradient(0, 0, 50, 0);
      a.addColorStop(0, '#fff');
      a.addColorStop(1, '#fff0');
      c.fillStyle = a;
      c.fillRect(0, 0, 50, h);
    });
    ctx.drawImage(strip, 0, 0);
  });
  const mist = texture(72, 60, (c) => {
    const grad = c.createRadialGradient(36, 30, 0, 36, 30, 31);
    grad.addColorStop(0, '#fff7dfe8');
    grad.addColorStop(0.45, '#ffefdf75');
    grad.addColorStop(1, '#ffedde00');
    c.fillStyle = grad;
    c.fillRect(0, 0, 72, 60);
  });
  const wheel = texture(130, 130, (c) => {
    c.beginPath();
    c.arc(65, 65, 64, 0, PI * 2);
    c.clip();
    c.drawImage(bike, 116, 531, 130, 130, 0, 0, 130, 130);
  });
  function resize() {
    const rect = { width: art.clientWidth, height: art.clientHeight };
    if (!rect.width || !rect.height) return;
    W = rect.width;
    H = rect.height;
    compact = W <= 640;
    D = min(devicePixelRatio || 1, lite ? 1 : 2, 1500 / W);
    span = W * (compact ? 0.59 : 0.35);
    foot = H * (compact ? 0.94 : 0.95);
    shore = H * 0.76;
    horizon = H * (compact ? 0.48 : 0.466);
    skyWidth = max(W * 1.06, (sea.naturalWidth * horizon) / split);
    skyX = max(W * 1.013 - skyWidth, W * (compact ? 0.485 : 0.644) - skyWidth * 0.656);
    for (const ctx of [water, g]) {
      ctx.canvas.width = Math.round(W * D);
      ctx.canvas.height = Math.round(H * D);
      ctx.setTransform(D, 0, 0, D, 0, 0);
    }
    // Only draw already scaled layers on each frame.
    const factor = min(1, ((span * D) / bike.width) * 1.15);
    for (const tex of parts.keys()) {
      const w = Math.round(tex.width * factor),
        h = Math.round(tex.height * factor);
      parts.set(
        tex,
        texture(w, h, (c) => {
          c.imageSmoothingQuality = 'high';
          c.drawImage(tex, 0, 0, w, h);
        }),
      );
    }
  }
  function spray(x: number, t: number, size: number) {
    const f = t / 1.34;
    if (f > 1) return;
    const a = ramp(0, 0.14, f) * ramp(1, 0.42, f),
      height = size * 4 * f * (1 - f);
    water.globalAlpha = a * 0.71;
    for (let i = 0; i < 12; i++) {
      const r = size * (0.23 + 0.78 * f);
      water.drawImage(
        mist,
        x + size * (0.38 + f * 0.67) * sin(i * 9.22) - r * 0.5,
        shore - height * (0.45 + 0.22 * sin(17 * i)) - r * 0.33,
        r,
        r,
      );
    }
    water.fillStyle = '#fff7df';
    water.globalAlpha = a * 0.95;
    for (let i = 0; i < 37; i++) {
      const v = abs(sin(i * 137)),
        dy = height * (0.33 + 0.82 * v);
      water.fillRect(
        x + size * (sin(i * 77.3) * (0.12 + f * 1.17) - f * 0.15),
        shore - dy + size * f * f * 0.17,
        0.65 + 0.74 * v,
        0.67 + 1.04 * v,
      );
    }
    water.globalAlpha = 1;
  }
  function coast(t: number, travel: number) {
    const c = water,
      sw = sea.naturalWidth,
      sh = sea.naturalHeight;
    const dx = skyX - 0.011 * W * sin(0.37 * t),
      h = shore - horizon;
    c.drawImage(
      sea,
      0,
      0,
      sw,
      split,
      dx,
      horizon - (split * skyWidth) / sw,
      skyWidth,
      (split * skyWidth) / sw + 1,
    );
    const bands = lite ? 14 : 26;
    for (let i = 0; i < bands; i++) {
      const u = i / bands,
        dy = sin(13 * u - t * 1.75) * 0.011 * u;
      const next = (i + 1) / bands,
        ds = sin(13 * next - t * 1.75) * 0.011 * next;
      const shift = sin(7 * u + t * 1.42) * 0.007 * W * u;
      c.drawImage(
        sea,
        0,
        split + (sh - split) * (u + dy) * 0.985,
        sw,
        (sh - split) * (1 / bands + ds - dy) * 0.985,
        dx + shift,
        horizon + u * h,
        skyWidth,
        h / bands + 1,
      );
    }
    const sun = dx + skyWidth * 0.656;
    c.fillStyle = '#fff3b5';
    for (let i = 0; i < 38; i++) {
      const u = (i * 0.673 + t * 0.09) % 1;
      c.globalAlpha = (0.25 + 0.24 * sin(t * 3.8 + i * 17)) * sin(PI * u);
      c.fillRect(
        sun + (sin(74 * i + u) * (0.024 + 0.12 * u) - 0.012) * W,
        horizon + h * u,
        1 + u * 8,
        0.65 + 0.9 * u,
      );
    }
    c.globalAlpha = 1;
    const flock = (t * 0.044 + 0.26) % 1.18;
    for (let i = 0; i < 4; i++) {
      const x = (1.04 - flock + 0.034 * i) * W,
        y = horizon * (0.51 + 0.057 * sin(i * 4.5) + 0.05 * cos(t * 1.5 + i * 0.41));
      const r = H * (0.012 + 0.002 * cos(i)),
        v = r * (0.24 + 0.51 * sin(t * 7.4 + i * 2.3));
      c.beginPath();
      c.moveTo(x - r, y - v);
      c.quadraticCurveTo(x - r * 0.45, y - r * 0.29 - v * 0.5, x, y);
      c.quadraticCurveTo(x + r * 0.47, y - r * 0.32 - v * 0.5, x + r, y - v);
      c.lineWidth = max(0.9, H * 0.0026);
      c.strokeStyle = '#592d31bd';
      c.stroke();
    }
    spray((compact ? 0.29 : 0.47) * W - 0.08 * span * ((t + 2.6) % 5.2), (t + 2.6) % 5.2, H * 0.093);
    spray((compact ? 0.98 : 0.99) * W - 0.06 * span * ((t + 0.12) % 4.55), (t + 0.12) % 4.55, H * 0.129);
    const tile = ((H - shore) * road.width) / road.height;
    // The foreground asphalt moves by exactly the distance rolled by the tires.
    const offset = (travel * 0.76) % tile;
    for (let x = -offset; x < W; x += tile) c.drawImage(road, x, shore, tile + 0.35, H - shore + 0.8);
    const y = shore + 0.49 * (H - shore);
    const phase = travel % tile;
    for (let x = -phase; x < W; x += tile)
      c.drawImage(road, 0, 119, road.width, 125, x, y, tile + 0.4, H - y + 0.8);
  }
  function contact(x: number, y: number, w: number, h: number, alpha: number) {
    g.save();
    g.translate(x, y);
    g.scale(w, h);
    const gradient = g.createRadialGradient(0, 0, 0, 0, 0, 1);
    gradient.addColorStop(0, '#1d0a04');
    gradient.addColorStop(0.57, '#240c06ac');
    gradient.addColorStop(1, '#210e0500');
    g.fillStyle = gradient;
    g.globalAlpha = alpha;
    g.fillRect(-1, -1, 2, 2);
    g.restore();
  }
  function ride(t: number, offset: number, angle: number) {
    const s = span / bike.width;
    const x = W * (compact ? 0.042 : 0.394) + offset;
    g.clearRect(0, 0, W, H);
    g.save();
    g.translate(x, foot);
    g.scale(s, s);
    g.translate(0, -695);
    contact(521, 684, 545, 53, 0.74);
    contact(181, 693, 144, 14, 0.94);
    contact(902, 695, 143, 15, 0.94);
    drawRiders(g, passengers, t, level);
    for (const u of [181, 902]) {
      g.save();
      g.translate(u, 596);
      g.rotate(angle);
      g.drawImage(wheel, -65, -65);
      g.restore();
    }
    g.save();
    g.clip(new Path2D('M840 478L874 466L917 593Q918 622 888 604Z'));
    g.drawImage(bike, 0, 0);
    g.restore();
    g.restore();
  }
  function app(t: number) {
    const { u, reveal } = phoneAt(t);
    const entry = 1 - ramp(0, 0.96, t);
    phone.style.transform = 'translate(-50%,' + entry * 5.6 + '%) rotate(' + (4 + entry * 2.8) + 'deg)';
    selection.style.transform = 'translateY(' + 100 * (1 - reveal) + '%)';
    pulse.style.opacity = String(ramp(0.98, 1.13, u) * ramp(2.57, 1.44, u));
    pulse.style.transform = 'translate(-50%,-50%) scale(' + (0.65 + 1.5 * ramp(0.93, 2.64, u)) + ')';
    const trace = ramp(3.54, 4.96, u);
    track.style.opacity = String(sin(PI * trace));
    track.style.strokeDashoffset = String(0.15 - 1.17 * trace);
    fare.style.opacity = String(ramp(4.85, 5.16, u) * ramp(6.25, 5.25, u) * 0.92);
  }
  function draw(t: number) {
    if (!W) return;
    const { travel, offset, angle } = poseAt(t, span);
    coast(t, travel);
    ride(t, offset, angle);
    app(t);
  }
  resize();
  return { draw, resize };
}
