import { art } from './model';

// Only the two seaside chapters share a loop. The other cues play once
// per visit, even if the reader changes volume or scrolls back and forth.
export function mixForChapter(chapter: number) {
  if (chapter === 5) return { sea: 1, cue: 0 };
  if (chapter === 6) return { sea: .55, cue: 0 };
  return { sea: 0, cue: [1, 4, 9].includes(chapter) ? .85 : 0 };
}

const cues: Record<number, string> = { 1: 'pasos', 4: 'asiento', 5: 'orilla', 6: 'orilla', 9: 'puerta' };

export function createAmbience(onError: () => void) {
  const filePreview = location.protocol === 'file:' && !art('orilla.mp3').startsWith('data:');
  const media = filePreview ? new Audio() : null;
  const context = media ? null : new AudioContext();
  const master = context?.createGain();
  if (master && context) {
    master.gain.value = 0;
    master.connect(context.destination);
  }
  const played = new Set<string>();
  let live = true;
  let fade = 0;
  let pending = 0;
  let source: AudioBufferSourceNode | undefined;
  let request: AbortController | undefined;
  let started = 0;
  let duration = 0;
  let active: string | undefined;
  let gain = 0;
  let version = 0;

  function ramp(target: number, seconds: number) {
    if (context && master) master.gain.setTargetAtTime(target, context.currentTime, seconds);
    if (!media) return;
    cancelAnimationFrame(fade);
    const from = media.volume;
    const begin = performance.now();
    const tick = (now: number) => {
      const part = Math.max(0, Math.min(1, (now - begin) / (seconds * 3500)));
      media.volume = from + (target - from) * part;
      if (part < 1) fade = requestAnimationFrame(tick);
    };
    fade = requestAnimationFrame(tick);
  }
  function release() {
    source?.stop();
    source?.disconnect();
    source = undefined;
    duration = 0;
    if (media) { media.pause(); media.removeAttribute('src'); media.load(); }
  }
  async function play(key: string, id: number) {
    const loop = key === 'orilla';
    const url = art(key + '.mp3');
    if (media) {
      media.src = url;
      media.loop = loop;
      media.volume = loop ? 0 : gain;
      await media.play();
    } else if (context && master) {
      request = new AbortController();
      const response = await fetch(url, { signal: request.signal, credentials: 'omit' });
      if (!response.ok) throw new Error('Audio unavailable');
      const buffer = await context.decodeAudioData(await response.arrayBuffer());
      if (!live || id !== version) return;
      source = context.createBufferSource();
      source.buffer = buffer;
      source.loop = loop;
      duration = buffer.duration;
      source.connect(master);
      started = context.currentTime;
      source.start();
    }
    if (!live || id !== version) return;
    if (!loop) played.add(key);
    ramp(gain, loop ? .24 : .024);
  }

  return {
    async start() { await context?.resume(); },
    position() {
      if (!live || active !== 'orilla') return undefined;
      if (media && media.duration) return media.currentTime * (19 / media.duration);
      if (context && duration) return ((context.currentTime - started) % duration) * (19 / duration);
    },
    setScene(chapter: number, volume: number) {
      if (!live) return;
      const { sea, cue } = mixForChapter(chapter);
      gain = (sea + cue) * volume;
      const key = cues[chapter];
      if (key === active) {
        if (key) ramp(gain, volume ? .14 : .012);
        return;
      }
      const id = ++version;
      const playing = !!source || !!media?.getAttribute('src');
      active = key;
      request?.abort();
      window.clearTimeout(pending);
      ramp(0, .033);
      const change = () => {
        release();
        if (key && !played.has(key)) {
          void play(key, id).catch(() => { if (live && id === version) onError(); });
        }
      };
      if (playing) pending = window.setTimeout(change, 165);
      else change();
    },
    stop() {
      if (!live) return;
      live = false;
      request?.abort();
      window.clearTimeout(pending);
      ramp(0, .025);
      window.setTimeout(() => {
        cancelAnimationFrame(fade);
        release();
        void context?.close();
      }, 150);
    },
  };
}
