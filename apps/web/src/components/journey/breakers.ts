// Break the near swell against the seawall. The impact travels along the
// stones, the foam lifts in sheets, then individual drops fall under gravity.
type Surface = CanvasRenderingContext2D;
// Three strong accents at ~1, 7.3 and 13.7 s, separated by smaller splashes.
const period = 19 / 6;

export function breaker(time: number) {
  const cycle = Math.floor((time + .045) / period);
  const age = time + .045 - cycle * period;
  return { cycle, age, left: cycle % 3 === 0 || cycle % 3 === 1 };
}

function randomSeries() {
  let state = 537;
  return () => {
    state = Math.imul(state, 1664525) + 1013904223 | 0;
    return (state >>> 0) / 4294967296;
  };
}

export function createBreakers(full: boolean) {
  const rand = randomSeries();
  const drops = Array.from({ length: full ? 560 : 238 }, (_, i) => {
    const u = rand() * 2 - 1;
    const power = (1 - u*u*.76) * (.89 + .11 * Math.cos(u * 14));
    const foam = i % 3 !== 0;
    return {
      foam, u, delay: .22 + .36 * u + rand() * .32,
      lift: (foam ? .34 + .65 * rand() : .52 + .75 * rand()) * Math.sqrt(power),
      spread: (rand() - .5) * .63 + .21 * u,
      size: foam ? .032 + rand() * .103 : .005 + rand() ** 3 * .017,
      hue: rand(),
    };
  });
  const brush = document.createElement('canvas');
  brush.width = brush.height = 64;
  const pen = brush.getContext('2d');
  if (pen) {
    // A translucent, ragged edge picks up the pink and gold of the sky.
    const haze = pen.createRadialGradient(32,32,1,32,32,32);
    haze.addColorStop(0, '#ffdfc6cd');
    haze.addColorStop(.48, '#ffede1a4');
    haze.addColorStop(1, '#fff4df00');
    pen.fillStyle = haze;
    pen.fillRect(0,0,64,64);
    for (let i = 0; i < 85; i++) {
      const a = rand() * Math.PI * 2, d = rand() * 27;
      pen.fillStyle = i % 3 === 0 ? '#fff7dbca' : '#fff1ec83';
      pen.beginPath();
      pen.arc(32 + Math.cos(a)*d, 32 + Math.sin(a)*d, .5+rand()*3, 0, 2*Math.PI);
      pen.fill();
    }
  }
  return (ctx: Surface, time: number, top: number, scroll: number) => {
    const { age, cycle, left } = breaker(time);
    if (age > 2.45) return;
    const {width:w,height:h} = ctx.canvas;
    const extent = Math.min(w*.29, h*.17) * (cycle % 2 ? .68 : .97 + .075 * Math.cos(cycle * 3));
    const center = w * (left ? .22 : .84) - (age - .85) * h * .15 - scroll;
    ctx.save();
    ctx.translate(center,top);
    ctx.scale(left ? extent : -extent,extent);
    ctx.beginPath();
    ctx.rect(-4,-3,8,3.01);
    ctx.clip();
    for (const p of drops) {
      const t = age - p.delay;
      if (t <= 0) continue;
      const y = t * (2.35 * t - 3.17 * p.lift);
      if (y > p.size) continue;
      const x = p.u * 1.52 + t * p.spread;
      const fade = Math.max(0, Math.min(1,t*8, (1.83-t)*1.8));
      if (p.foam) {
        const r = p.size * (1.15 + t * 1.35);
        ctx.globalAlpha = fade * (full ? .64 : .83) * Math.max(0,1-t*.72);
        ctx.drawImage(brush,x-r,y-r,r*2,r*2);
      } else {
        ctx.globalAlpha = fade * .85;
        ctx.fillStyle = p.hue > .45 ? '#fff4dc' : '#ffd2a7';
        ctx.beginPath();
        ctx.ellipse(x,y,p.size*.76,p.size*(1+Math.abs(t-.55)*1.5),.13,0,Math.PI*2);
        ctx.fill();
      }
    }
    ctx.restore();
  };
}
