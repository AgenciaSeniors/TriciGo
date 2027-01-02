// Coordinates in the original 684px-wide driver artwork. The transparent
// margins vary, so align the two tyre contact patches, never the image box.
type Wheel = readonly [hubX: number, hubY: number, radius: number, rimX: number, rimY: number, footX: number, footY: number];
type Rig = {
  height: number;
  front: Wheel;
  rear: Wheel;
  stop: readonly [x: number, y: number, scale: number];
  horizon: number;
  driveTime: number;
  lights: readonly [number, number][];
};

export const rides = {
  Pancho: {
    height: 582,
    front: [602, 482, 74, 41, 48, 612, 556], rear: [83, 451, 73, 40, 49, 94, 524],
    stop: [551, 652, 1.01], horizon: 414, driveTime: 2.66, lights: [[589, 314]],
  },
  Yani: {
    height: 751,
    front: [577, 624, 105, 64, 70, 580, 729], rear: [129, 598, 109, 69, 73, 131, 707],
    stop: [551, 652, .82], horizon: 372, driveTime: 2.13, lights: [[583, 443]],
  },
  Rafa: {
    height: 415,
    front: [454, 332, 64, 31, 32, 460, 396], rear: [116, 310, 60, 28, 30, 121, 370],
    stop: [684, 648, 1.178], horizon: 290, driveTime: 2.54, lights: [[573, 238], [657, 193]],
  },
  Mariela: {
    height: 461,
    front: [452, 377, 72, 36, 38, 458, 449], rear: [84, 350, 68, 33, 36, 90, 418],
    stop: [670, 658, 1.16], horizon: 378, driveTime: 2.72, lights: [[564, 259], [660, 232]],
  },
} as const satisfies Record<string, Rig>;

export type Driver = keyof typeof rides;
export type Shot = { name: Driver; street: HTMLImageElement; vehicle: HTMLImageElement };
type Context = CanvasRenderingContext2D;

export const shotSeconds = 5.7;
const fade = .56;
const clamp = (v: number) => Math.max(0, Math.min(1, v));
const ease = (v: number) => clamp(v) ** 2 * (3 - 2 * clamp(v));

// The tyre follows a straight line projected from the street's vanishing point.
// Brake smoothly at the curb. Keep the contact points still during the hold.
export function position(name: Driver, seconds: number) {
  const { stop: [x, y, size], horizon, driveTime } = rides[name];
  const u = clamp(seconds / driveTime);
  const departure = clamp((seconds - 4.48) / 1.22);
  const remaining = (1 - u) ** 2 * (1 + 1.34 * u) - .27 * departure ** 2;
  const scale = 1 - .71 * remaining;
  const distance = (1400 - x) / (.71 * size) * Math.log(scale);
  return {
    x: x + (1400 - x) * remaining,
    y: horizon + (y - horizon) * scale,
    scale: size * scale,
    distance,
  };
}

function ellipse(ctx: Context, x: number, y: number, w: number, h: number, color: string, alpha: number) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(w, h);
  const gradient = ctx.createRadialGradient(0, 0, .1, 0, 0, 1);
  gradient.addColorStop(0, color);
  gradient.addColorStop(1, 'transparent');
  ctx.globalAlpha *= alpha;
  ctx.fillStyle = gradient;
  ctx.fillRect(-1, -1, 2, 2);
  ctx.restore();
}

function ground(ctx: Context, { front, rear }: Rig) {
  const [, , , , , x, y] = front;
  const [, , , , , rx, ry] = rear;
  ctx.save();
  ctx.translate((x + rx) / 2, (y + ry) / 2);
  ctx.rotate(Math.atan2(y - ry, x - rx));
  const length = (x - rx) / 2;
  ellipse(ctx, -14, -18, length + 195, 87, '#241608', .65);
  ellipse(ctx, 0, -12, length + 100, 40, '#150c07', .84);
  ctx.restore();
  for (const [, , radius, , , px, py] of [front, rear]) {
    ellipse(ctx, px, py - 1, radius * 1.26, 18, '#170d09', .88);
    ellipse(ctx, px, py, radius * .69, 6, '#080505', 1);
  }
}

function spin(ctx: Context, shot: Shot, wheel: Wheel, distance: number) {
  const [x, y, radius, w, h] = wheel;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(w, h);
  ctx.beginPath();
  ctx.arc(0, 0, 1, 0, 2 * Math.PI);
  ctx.clip();
  // Keep the fork, axle and the rider's feet fixed in front of the wheel.
  if (shot.name === 'Yani' || (shot.name === 'Pancho' && x > 500)) {
    const front = x > 500;
    ctx.beginPath();
    ctx.rect(-1, -1, 2, 2);
    if (front) {
      ctx.moveTo(-1, -1.2);
      ctx.lineTo(-.25, -1.2);
      ctx.lineTo(.16, 0);
      ctx.lineTo(-.34, .18);
    } else {
      ctx.moveTo(.11, -1.2);
      ctx.lineTo(1.1, -1.2);
      ctx.lineTo(1.1, .44);
      ctx.lineTo(0, .24);
    }
    ctx.closePath();
    ctx.clip('evenodd');
    ctx.beginPath();
    ctx.rect(-1, -1, 2, 2);
    ctx.moveTo(.35, 0);
    ctx.arc(0, 0, .35, 0, 2 * Math.PI);
    ctx.clip('evenodd');
  }
  ctx.rotate(distance / radius);
  ctx.scale(1 / w, 1 / h);
  ctx.drawImage(shot.vehicle, -x, -y);
  ctx.restore();
}

type Gesture = {
  elbow: [number, number];
  rest: number;
  amplitude: number;
  tempo: number;
  arm: string;
  joint: [number, string, string];
  outline?: string;
  foreground?: string;
  eyes: [number, number, number, number, number];
  skin: string;
};

// Coordinates in each driver's own pose. Clip only the free forearm, keeping
// the elbow inside the sleeve and the mirror, rim or door in front of it.
const gestures: Record<Driver, Gesture> = {
  Pancho: {
    elbow: [481, 180], joint: [21, '#efd5b2', '#a27655'], rest: 1.94, amplitude: .185, tempo: 12,
    arm: 'M461 160 L470 145 L476 137 L469 118 L477 105 L482 82 L514 77 L546 96 L524 148 L515 177 Q487 193 461 160Z',
    foreground: 'M481 214 Q483 188 505 190 Q526 191 527 214 L526 227 L544 253 L535 259 L517 235 Q488 251 481 214Z',
    eyes: [397, 94, 440, 98, 8], skin: '#b97246',
  },
  Yani: {
    elbow: [153, 228], joint: [31, '#3c496d', '#202033'], rest: 2.21, amplitude: .255, tempo: 14,
    arm: 'M116 214 L103 189 L115 172 L99 110 L120 89 L156 86 L183 106 L177 155 L168 170 L177 205 L182 211 Q158 232 116 214Z',
    eyes: [268, 102, 317, 106, 9.5], skin: '#c47c4a',
  },
  Rafa: {
    elbow: [328, 143], joint: [15, '#774228', '#371a0d'], rest: 1.32, amplitude: .147, tempo: 10,
    arm: 'M311 128 L315 116 L305 90 L319 84 L324 63 L352 64 L373 76 L365 111 L346 148 Q321 156 311 128Z',
    foreground: 'M342 176 Q357 130 389 132 L397 140 L376 174 L411 174 L411 189 L323 189 L323 176Z',
    eyes: [251, 87, 281, 87, 5], skin: '#77432d',
  },
  Mariela: {
    elbow: [169, 172], joint: [17, '#d6905e', '#ae6e40'], rest: 1.99, amplitude: .2, tempo: 12.7,
    arm: 'M148 156 L122 126 L131 102 L154 95 L168 100 L169 117 Q186 107 184 129 L176 148 L179 156Z',
    outline: 'M151 165 L143 149 Q139 145 127 123 Q125 114 134 116 L140 123 L136 108 Q136 100 144 104 L149 115 L147 104 Q149 94 156 101 L160 111 Q159 99 166 104 L170 125 Q180 107 182 121 L177 145 L176 150 L182 164 Q173 180 151 165Z',
    foreground: 'M120 185 L310 191 L310 214 L120 214Z',
    eyes: [231, 99, 262, 99, 6], skin: '#b17244',
  },
};

export function gestureAt(name: Driver, seconds: number) {
  const { rest, amplitude, tempo } = gestures[name];
  const t = seconds - rides[name].driveTime;
  const raise = ease((t + .05) / .48);
  const lower = ease((seconds - 4.02) / .46);
  const wave = Math.sin((t - .4) * tempo) * ease((t - .28) / .24) * (1 - ease((t - .83) / .54));
  const angle = rest * (1 - raise + lower) + amplitude * wave * (1 - lower);
  const blink = (start: number) => ease((seconds - start) / .05) * (1 - ease((seconds - start - .09) / .085));
  return { angle, blink: Math.max(blink(1.4), blink(rides[name].driveTime + .17), blink(4.24)) };
}

function driver(ctx: Context, shot: Shot, seconds: number) {
  const { elbow: [x, y], eyes, arm, foreground, skin, joint, outline } = gestures[shot.name];
  const { angle, blink } = gestureAt(shot.name, seconds);
  const limb = new Path2D(arm);
  const body = new Path2D();
  body.rect(0, 0, 684, rides[shot.name].height);
  body.addPath(limb);
  if (shot.name === 'Mariela') {
    // The seat back becomes visible as the arm lowers.
    const seat = ctx.createLinearGradient(116, 126, 161, 154);
    seat.addColorStop(0, '#403936');
    seat.addColorStop(1, '#121115');
    ctx.fillStyle = seat;
    ctx.fill(new Path2D('M116 178 Q116 106 143 105 Q176 104 184 138 L186 180Z'));
  }
  const [r, light, shade] = joint;
  const fabric = ctx.createRadialGradient(x, y - r * .66, 0, x, y, r);
  fabric.addColorStop(0, light);
  fabric.addColorStop(1, shade);
  ctx.fillStyle = fabric;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.save();
  ctx.clip(body, 'evenodd');
  ctx.drawImage(shot.vehicle, 0, 0);
  ctx.restore();
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.translate(-x, -y);
  ctx.clip(outline ? new Path2D(outline) : limb);
  ctx.drawImage(shot.vehicle, 0, 0);
  ctx.restore();
  if (foreground) {
    ctx.save();
    ctx.clip(new Path2D(foreground));
    ctx.drawImage(shot.vehicle, 0, 0);
    ctx.restore();
  }
  if (blink > .01) {
    const [lx, ly, rx, ry, radius] = eyes;
    ctx.save();
    ctx.globalAlpha = Math.min(1, 1.45 * blink);
    for (const [cx, cy] of [[lx, ly], [rx, ry]]) {
      ctx.fillStyle = skin;
      ctx.beginPath();
      ctx.arc(cx, cy, radius, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#492a1c';
      ctx.lineWidth = radius * .29;
      ctx.beginPath();
      ctx.moveTo(cx - radius, cy);
      ctx.quadraticCurveTo(cx, cy + radius * .58, cx + radius, cy);
      ctx.stroke();
    }
    ctx.restore();
  }
}

// Front compression from braking, a damped return, then weight shifts back
// on departure. The wheels and their contact shadows stay in road space.
export function pitchAt(name: Driver, seconds: number) {
  const time = seconds - rides[name].driveTime;
  const compression = time < 0 ? ease((time + .61) / .61)
    : Math.exp(-5.9 * time) * (Math.cos(time * 11) + 5.9 / 11 * Math.sin(time * 11));
  const release = ease((seconds - 4.48) / .52);
  const travel = name === 'Yani' ? .021 : name === 'Pancho' ? .013 : .017;
  return travel * (compression - .65 * release);
}

function chassis(ctx: Context, shot: Shot, seconds: number) {
  const { front, rear } = rides[shot.name];
  const pitch = pitchAt(shot.name, seconds);
  if (Math.abs(pitch) < .0002) {
    driver(ctx, shot, seconds);
    return;
  }
  const pivotX = rear[0] + (front[0] - rear[0]) * .32;
  const pivotY = rear[1];
  ctx.save();
  // Leave the lower tyre arcs out of the sprung assembly. Use a common
  // horizontal seam inside the rubber, beneath the mudguards.
  const tyres = new Path2D();
  for (const [x, y, r] of [front, rear]) tyres.rect(x - r - 6, y + r * .33, 2 * r + 12, r);
  const upper = new Path2D();
  upper.rect(-40, -40, 780, 900);
  upper.addPath(tyres);
  ctx.clip(upper, 'evenodd');
  ctx.translate(pivotX, pivotY);
  ctx.rotate(pitch);
  ctx.translate(-pivotX, -pivotY);
  driver(ctx, shot, seconds);
  ctx.restore();
  ctx.save();
  ctx.clip(tyres);
  ctx.drawImage(shot.vehicle, 0, 0);
  ctx.restore();
}

function drawVehicle(ctx: Context, shot: Shot, t: number) {
  const rig = rides[shot.name];
  const pos = position(shot.name, t);
  const dark = shot.name === 'Mariela';
  const dusk = shot.name === 'Rafa';
  ctx.save();
  ctx.translate(pos.x, pos.y);
  ctx.scale(-pos.scale, pos.scale);
  ctx.translate(-rig.front[5], -rig.front[6]);
  if (dark) {
    // Amber headlamps reflected by the wet road.
    ellipse(ctx, 727, 420, 194, 31, '#ffd597', .74);
    ellipse(ctx, 598, 450, 59, 101, '#ffb456', .38);
  }
  ground(ctx, rig);
  chassis(ctx, shot, t);
  spin(ctx, shot, rig.front, pos.distance);
  spin(ctx, shot, rig.rear, pos.distance);
  ctx.globalCompositeOperation = 'screen';
  const strength = dark ? .95 : dusk ? .54 : .17;
  for (const [x, y] of rig.lights) {
    ellipse(ctx, x, y, 76, 72, '#ffb247', strength * .8);
    ellipse(ctx, x, y, 42, 34, '#fff9cb', strength);
    if (dark) ellipse(ctx, x, y, 92, 5, '#ffda8c', .52);
  }
  ctx.restore();
}

function atmosphere(ctx: Context, name: Driver, t: number) {
  if (name === 'Mariela') {
    ctx.save();
    ctx.strokeStyle = 'rgba(210,227,255,.24)';
    ctx.beginPath();
    for (let i = 0; i < 44; i++) {
      const y = (i * 179 + t * (570 + (i % 5) * 43)) % 750 - 15;
      const x = (i * 91) % 1340 - y * .11;
      ctx.moveTo(x, y);
      ctx.lineTo(x - 1.4, y + 13);
    }
    ctx.stroke();
    ctx.restore();
  } else if (name === 'Rafa') {
    for (let i = 0; i < 16; i++) {
      ellipse(ctx, 385 + (i * 71) % 245, 273 + (i * 31) % 32, 9, 2, '#fff4cf', .72 * Math.sin(i + t * 3) ** 2);
    }
  } else {
    for (let i = 0; i < 5; i++) {
      const phase = (t / 5 + i * .19) % 1;
      ctx.save();
      ctx.translate(28 + i * 115 + phase * 170 + Math.sin(phase * 11 + i) * 32, phase * 754 - 17);
      ctx.rotate(i + t * 2.3);
      ctx.fillStyle = name === 'Pancho' ? '#e42a69' : '#dda83c';
      ctx.globalAlpha = .68 * (1 - ease((phase - .81) / .17));
      ctx.beginPath();
      ctx.ellipse(0, 0, 7, 1 + 3 * Math.abs(Math.cos(t * 3 + i)), 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }
}

export function drawPickup(ctx: Context, shot: Shot, next: Shot | undefined, seconds: number) {
  const t = Math.min(seconds, shotSeconds);
  ctx.save();
  ctx.scale(ctx.canvas.width / 1260, ctx.canvas.height / 720);
  ctx.save();
  // One camera transform for the street, wheels and shadows.
  const zoom = 1 + .055 * ease(t / 4.55) - .035 * ease((t - 4.55) / 1.15);
  ctx.translate(614 * (1 - zoom), 460 * (1 - zoom));
  ctx.scale(zoom, zoom);
  ctx.drawImage(shot.street, 0, 0, 1260, 720);
  drawVehicle(ctx, shot, t);
  atmosphere(ctx, shot.name, t);
  ctx.restore();
  if (next && t > shotSeconds - fade) {
    ctx.globalAlpha = ease((t - shotSeconds + fade) / fade);
    ctx.drawImage(next.street, 0, 0, 1260, 720);
  }
  ctx.restore();
}
