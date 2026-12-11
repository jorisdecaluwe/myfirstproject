const LAYERS = [
  { url: 'public/audio/outer-space.mp3', level: 0.72, delay: 0, buffer: null, nextAt: 0, gain: 1 },
  { url: 'public/audio/persistence.mp3', level: 1, delay: 0.3, buffer: null, nextAt: 0, gain: 1 },
];
const VOLUME = 0.32;
const FADE = 1.2;
const TARGET_RMS = 0.2;

function paint(button, on) {
  button.setAttribute('aria-pressed', on ? 'true' : 'false');
  button.title = on
    ? 'Two ambient sounds are mixed, at a low volume. Click to turn them off.'
    : 'Play a quiet mix of two ambient sounds';
}

function decodeBuffer(ctx, data) {
  return new Promise((resolve, reject) => {
    const decoded = ctx.decodeAudioData(data, resolve, reject);
    if (decoded && typeof decoded.then === 'function') decoded.then(resolve, reject);
  });
}

function normalize(ctx, buffer) {
  let sum = 0;
  let peak = 0;
  let count = 0;
  for (let channel = 0; channel < buffer.numberOfChannels; channel += 1) {
    const data = buffer.getChannelData(channel);
    for (let i = 0; i < data.length; i += 8) {
      const sample = data[i];
      const abs = sample < 0 ? -sample : sample;
      if (abs > peak) peak = abs;
      sum += sample * sample;
      count += 1;
    }
  }
  const rms = Math.sqrt(sum / Math.max(1, count));
  let gain = TARGET_RMS / Math.max(rms, 0.0001);
  if (gain > 40) gain = 40;
  if (Math.abs(gain - 1) < 0.05) return { buffer, gain: 1 };
  const lifted = ctx.createBuffer(buffer.numberOfChannels, buffer.length, buffer.sampleRate);
  for (let channel = 0; channel < buffer.numberOfChannels; channel += 1) {
    const source = buffer.getChannelData(channel);
    const dest = lifted.getChannelData(channel);
    for (let i = 0; i < source.length; i += 1) dest[i] = Math.tanh(source[i] * gain);
  }
  return { buffer: lifted, gain };
}

export function bindSpaceSound(button) {
  localStorage.removeItem('orbita-sound');
  const AudioContext = window.AudioContext || window.webkitAudioContext;
  let ctx = null;
  let master = null;
  let loading = null;
  let wanted = true;
  let running = false;
  let timer = 0;
  const voices = [];
  paint(button, true);

  function ensureContext() {
    if (!AudioContext) return null;
    if (!ctx) {
      ctx = new AudioContext();
      master = ctx.createGain();
      master.gain.value = 0;
      master.connect(ctx.destination);
    }
    return ctx;
  }

  function load() {
    const ready = LAYERS.filter((layer) => layer.buffer);
    if (ready.length === LAYERS.length) return Promise.resolve(ready);
    if (loading) return loading;
    const live = ensureContext();
    if (!live) return Promise.reject(new Error('No audio'));
    loading = Promise.all(LAYERS.map((layer) => {
      if (layer.buffer) return Promise.resolve(layer);
      return fetch(layer.url)
        .then((res) => {
          if (!res.ok) throw new Error(layer.url);
          return res.arrayBuffer();
        })
        .then((data) => decodeBuffer(live, data))
        .then((decoded) => {
          const lifted = normalize(live, decoded);
          layer.buffer = lifted.buffer;
          layer.gain = lifted.gain;
          return layer;
        })
        .catch(() => null);
    })).then((layers) => {
      const playable = layers.filter(Boolean);
      if (!playable.length) throw new Error('No audio');
      return playable;
    });
    return loading;
  }

  function schedule(layer, when) {
    const fade = Math.min(FADE, layer.buffer.duration / 8);
    const src = ctx.createBufferSource();
    const gain = ctx.createGain();
    src.buffer = layer.buffer;
    src.connect(gain);
    gain.connect(master);
    const end = when + layer.buffer.duration;
    gain.gain.setValueAtTime(0, when);
    gain.gain.linearRampToValueAtTime(layer.level, when + fade);
    gain.gain.setValueAtTime(layer.level, Math.max(when + fade, end - fade));
    gain.gain.linearRampToValueAtTime(0, end);
    src.start(when);
    src.stop(end + 0.05);
    voices.push(src);
    src.onended = () => {
      const index = voices.indexOf(src);
      if (index >= 0) voices.splice(index, 1);
    };
    return end - fade;
  }

  function keepAhead() {
    if (!running || !ctx || ctx.state !== 'running') return;
    LAYERS.forEach((layer) => {
      if (!layer.buffer) return;
      const horizon = ctx.currentTime + layer.buffer.duration;
      while (layer.nextAt < horizon) {
        const step = schedule(layer, Math.max(layer.nextAt, ctx.currentTime + 0.03));
        if (step <= layer.nextAt) break;
        layer.nextAt = step;
      }
    });
  }

  function begin() {
    if (!wanted || running) return;
    running = true;
    const now = ctx.currentTime;
    master.gain.cancelScheduledValues(now);
    master.gain.setValueAtTime(master.gain.value, now);
    master.gain.linearRampToValueAtTime(VOLUME, now + 1.4);
    LAYERS.forEach((layer) => {
      layer.nextAt = now + 0.05 + layer.delay;
    });
    keepAhead();
    timer = window.setInterval(keepAhead, 400);
    button.dataset.audio = 'playing';
    button.dataset.mix = LAYERS.filter((layer) => layer.buffer).map((layer) => layer.gain.toFixed(1)).join('+');
    window.removeEventListener('pointerdown', unlock, true);
    window.removeEventListener('keydown', unlock, true);
    window.removeEventListener('touchstart', unlock, true);
  }

  function start() {
    if (!wanted) return;
    const live = ensureContext();
    if (!live) return;
    load().then(() => {
      if (!wanted) return;
      if (live.state === 'running') {
        begin();
        return;
      }
      live.resume().then(() => {
        if (wanted) begin();
      }).catch(() => {
        button.dataset.audio = 'blocked';
      });
    }).catch(() => {
      button.dataset.audio = 'blocked';
    });
  }

  function stop() {
    wanted = false;
    running = false;
    window.clearInterval(timer);
    timer = 0;
    LAYERS.forEach((layer) => {
      layer.nextAt = 0;
    });
    if (ctx && master) {
      const now = ctx.currentTime;
      master.gain.cancelScheduledValues(now);
      master.gain.setValueAtTime(master.gain.value, now);
      master.gain.linearRampToValueAtTime(0, now + 0.35);
    }
    window.setTimeout(() => {
      if (wanted) return;
      voices.forEach((src) => {
        try { src.stop(); } catch (error) { /* already finished */ }
      });
      voices.length = 0;
    }, 400);
    button.dataset.audio = 'paused';
  }

  function unlock(event) {
    if (event.target && event.target.closest && event.target.closest('#sound-toggle')) return;
    if (!wanted || running) return;
    start();
  }

  button.addEventListener('click', () => {
    if (running) {
      paint(button, false);
      stop();
      return;
    }
    wanted = true;
    paint(button, true);
    start();
  });

  window.addEventListener('pointerdown', unlock, true);
  window.addEventListener('keydown', unlock, true);
  window.addEventListener('touchstart', unlock, true);
  start();
}
