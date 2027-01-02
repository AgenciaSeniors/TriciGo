// Articulated parts in the native coordinates of viajeros.webp. Prepare
// cutouts once; the road, wheel hubs, seat and handlebars never shift.
import { ramp, texture } from './drawing';
const { PI, sin, cos } = Math;
interface Part {
  x: number;
  y: number;
  art: HTMLCanvasElement;
}
interface Scale {
  (tex: HTMLCanvasElement): HTMLCanvasElement;
}
export function seatPassengers(photo: HTMLCanvasElement, prepare: (tex: HTMLCanvasElement) => void) {
  const body = texture(photo.width, photo.height, (c) => c.drawImage(photo, 0, 0));
  const c = body.getContext('2d')!;
  function cut([x, y, w, h]: number[], d: string, repair: () => void) {
    const path = new Path2D(d);
    const art = texture(w, h, (b) => {
      b.translate(-x, -y);
      b.clip(path);
      b.drawImage(body, 0, 0);
    });
    c.save();
    c.clip(path);
    c.clearRect(x, y, w, h);
    repair();
    c.restore();
    prepare(art);
    return { x, y, art };
  }
  function fill(d: string, shade: string) {
    c.fillStyle = shade;
    c.fill(new Path2D(d));
  }
  function lining(x: number, y: number, w: number, h: number) {
    // Continue the dark fabric of the awning behind the hair or cap.
    c.drawImage(photo, 392, 114, 42, 15, x, y, w, h);
  }
  const driver = cut(
    [545, 47, 203, 194],
    'M559 147C561 96 593 59 635 58Q665 58 679 74L747 49V233H683Q629 217 604 198L590 194L552 196Z',
    () => {
      fill('M540 39H660L665 67Q602 102 569 136L541 134Z', '#9d370e');
      c.drawImage(photo, 541, 49, 127, 30, 541, 49, 127, 33);
      lining(549, 81, 59, 56);
      fill('M587 183L626 181L668 221L659 236L584 196Z', '#713716');
      c.drawImage(photo, 585, 201, 25, 9, 584, 195, 33, 11);
    },
  );
  const nena = cut(
    [137, 109, 174, 155],
    'M139 157C147 118 208 96 224 138Q251 134 270 151L280 167Q292 170 290 186L296 202Q306 212 297 222Q296 241 277 252Q255 272 214 251Q207 265 201 255L182 252L145 230L139 186Z',
    () => {
      lining(136, 107, 136, 39);
      fill('M244 113L315 127L312 208L297 214L280 180Z', '#321910');
      fill('M273 227L310 218L310 260L268 260Z', '#925913');
      fill('M188 265L216 243L267 241L289 260L284 267Z', '#643c4f');
      c.drawImage(photo, 202, 269, 17, 14, 207, 248, 30, 20);
    },
  );
  const yoel = cut(
    [244, 86, 159, 149],
    'M246 149L246 118L264 100Q292 120 329 94Q351 113 379 110L390 122L400 145L400 206L382 211Q362 238 324 204Q305 216 281 206L254 185Z',
    () => {
      lining(241, 90, 163, 50);
      fill('M319 194L360 194L381 210L373 226L319 225Z', '#642f15');
    },
  );
  // Provide overlap for the top curls when Yoel tilts down to listen.
  const curls = yoel.art.getContext('2d')!;
  curls.globalCompositeOperation = 'destination-over';
  for (const [x, y, r] of [
    [272, 106, 9],
    [286, 113, 10],
    [300, 112, 9],
    [320, 103, 9],
    [332, 99, 9],
    [348, 107, 10],
    [364, 111, 10],
  ]) {
    curls.save();
    curls.beginPath();
    curls.arc(x - yoel.x, y - yoel.y, r, 0, PI * 2);
    curls.clip();
    curls.drawImage(photo, 291, 119, 18, 18, x - yoel.x - r, y - yoel.y - r, 2 * r, 2 * r);
    curls.restore();
  }
  const fan = cut(
    [191, 255, 134, 83],
    'M197 305Q214 267 249 261Q288 254 319 287L286 319Q275 313 263 322L247 330Z',
    () => {
      fill('M190 257H326V336H190Z', '#824263');
      for (let j = 0; j < 5; j++)
        for (let i = 0; i < 6; i++) c.drawImage(photo, 186, 314, 25, 14, 193 + i * 24, 260 + j * 14, 25, 15);
      fill('M285 286L291 282L293 333L287 335Z', '#edd0a8');
      fill('M295 246L325 256L326 299Z', '#62562e');
      fill('M235 255L279 254L274 260L240 264Z', '#643c4f');
    },
  );
  // Keep the curls tucked under the scalloped border.
  const hem = texture(170, 38, (b) => {
    b.translate(-239, -73);
    b.clip(new Path2D('M239 73H409V97L386 96Q358 122 334 91L326 91Q301 125 270 95L239 104Z'));
    b.drawImage(photo, 0, 0);
  });
  prepare(body);
  return { body, driver, yoel, nena, fan, hem };
}
export function drawRiders(
  g: CanvasRenderingContext2D,
  passengers: ReturnType<typeof seatPassengers>,
  clock: number,
  level: Scale,
) {
  const { body, driver, yoel, nena, fan, hem } = passengers;
  const s = clock % 11.8;
  // Each gesture has a rise, an individual hold and a slower release.
  const beat = (a: number, b: number, c: number, d: number) => ramp(a, b, s) * ramp(d, c, s);
  const nod = beat(0.13, 0.55, 0.59, 1.05) + 0.72 * beat(4.44, 4.92, 5, 5.56) + beat(8.3, 8.82, 8.9, 9.37);
  const listen = beat(0.79, 1.53, 1.89, 2.46) + 0.7 * beat(6.9, 7.47, 7.85, 8.4);
  const smile = beat(1.64, 2.13, 2.5, 3.2) + beat(7.49, 8.01, 8.33, 8.87);
  const laugh = beat(2.21, 2.43, 2.5, 2.77) + 0.72 * beat(2.78, 2.94, 3, 3.29) + beat(8.16, 8.45, 8.55, 8.88);
  const road = sin(clock * 6.27) + 0.3 * sin(clock * 9.13);
  function joint(
    part: Part,
    x: number,
    y: number,
    angle: number,
    dx: number,
    dy: number,
    drawEyes: (() => void) | null,
    tip = 1,
  ) {
    g.save();
    g.translate(x + dx, y + dy);
    g.rotate((angle * PI) / 180);
    g.scale(1, tip);
    g.translate(-x, -y);
    const { art } = part;
    g.drawImage(level(art), part.x, part.y, art.width, art.height);
    if (drawEyes) drawEyes();
    g.restore();
  }
  function blink(times: number[], eyes: number[][], tone: string) {
    for (const at of times) {
      const dt = s - at;
      if (dt < 0 || dt > 0.21) continue;
      const q = ramp(0, 0.078, dt) * ramp(0.21, 0.107, dt);
      for (const [x, y, rx, ry, angle] of eyes) {
        g.save();
        g.translate(x, y);
        g.rotate(angle);
        g.beginPath();
        g.ellipse(0, 0, rx, ry, 0, 0, 2 * PI);
        g.clip();
        const h = ry * (2 * q - 1);
        g.fillStyle = tone;
        g.beginPath();
        g.moveTo(-rx, -ry);
        g.lineTo(rx, -ry);
        g.lineTo(rx, h);
        g.quadraticCurveTo(0, h + ry * 0.41, -rx, h);
        g.fill();
        if (q > 0.54) {
          g.strokeStyle = '#462012';
          g.lineWidth = 1.85;
          g.beginPath();
          g.moveTo(-rx * 0.9, 0);
          g.quadraticCurveTo(0, ry * 0.74, rx * 0.9, -ry * 0.14);
          g.stroke();
        }
        g.restore();
      }
    }
  }
  g.drawImage(level(body), 0, 0, body.width, body.height);
  joint(
    driver,
    626,
    205,
    4.6 * nod - 1.45 * sin(clock * 2.32) + 0.42 * road,
    0.9 * nod,
    1.1 * road + 1.3 * sin(clock * 2) + 1.4 * nod,
    () => {
      blink(
        [0.29, 4.74, 8.61],
        [
          [671, 143.5, 7.9, 8.8, -0.18],
          [703, 138.5, 5.5, 6.8, -0.25],
        ],
        '#d38952',
      );
    },
  );
  joint(
    yoel,
    345,
    214,
    -4.9 * listen + 3.45 * laugh + 1.35 * sin(clock * 2.52),
    -1.45 * listen,
    -3.7 * laugh + 1.28 * sin(clock * 2.64) + 0.7 * road,
    () => {
      blink(
        [1.06, 3.04, 7.2, 10.58],
        [
          [338, 173.5, 7.6, 7.7, -0.27],
          [363.5, 162, 6.4, 7.1, -0.28],
        ],
        '#b56034',
      );
    },
  );
  g.drawImage(hem, 239, 73);
  joint(
    nena,
    232,
    244,
    4.45 * smile - 1.9 * sin(clock * 2.29 + 0.72) - 2.35 * laugh,
    smile,
    1.17 * sin(clock * 2.35 + 0.82) - 2.7 * laugh + 0.52 * road,
    () => {
      blink(
        [1.87, 5.7, 8.06, 10.07],
        [
          [236, 201, 7.1, 7.4, -0.34],
          [269.5, 183.5, 6.8, 7, -0.44],
        ],
        '#ce7d46',
      );
    },
  );
  // Nena fans herself in short groups, with the grip locked under her thumb.
  const pulse = beat(0.48, 0.95, 2.48, 2.93) + beat(4.22, 4.63, 5.57, 6.03) + beat(7.88, 8.21, 10.36, 10.89);
  const wave = sin(s * 8.9 + 0.36 * sin(2.65 * s));
  joint(
    fan,
    262,
    323,
    1.1 * sin(clock * 2.15) + pulse * (wave * 8.9 - 1),
    0,
    0,
    null,
    1 - pulse * (0.14 + 0.135 * cos(s * 8.9)),
  );
}
