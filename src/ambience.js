const TRACK = 'public/audio/outer-space.mp3';
const VOLUME = 0.38;
const FADE = 1.2;

function paint(button, on) {
  button.setAttribute('aria-pressed', on ? 'true' : 'false');
  button.title = on
    ? 'Ambient sound is on, at a low volume. Click to turn it off.'
    : 'Play a quiet ambient sound';
}

export function bindSpaceSound(button) {
  localStorage.removeItem('orbita-sound');
  const AudioContext = window.AudioContext || window.webkitAudioContext;
  let ctx = null;
  let master = null;
  let buffer = null;
  let loading = null;
  let wanted = true;
  let running = false;
  let nextAt = 0;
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
    if (buffer) return Promise.resolve(buffer);
    if (loading) return loading;
    const live = ensureContext();
    if (!live) return Promise.reject(new Error('No audio'));
    loading = fetch(TRACK)
      .then((res) => res.arrayBuffer())
      .then((data) => new Promise((resolve, reject) => {
        const decoded = live.decodeAudioData(data, resolve, reject);
        if (decoded && typeof decoded.then === 'function') decoded.then(resolve, reject);
      }))
      .then((decoded) => {
        buffer = decoded;
        return decoded;
      });
    return loading;
  }

  function schedule(when) {
    const fade = Math.min(FADE, buffer.duration / 8);
    const src = ctx.createBufferSource();
    const gain = ctx.createGain();
    src.buffer = buffer;
    src.connect(gain);
    gain.connect(master);
    const end = when + buffer.duration;
    gain.gain.setValueAtTime(0, when);
    gain.gain.linearRampToValueAtTime(1, when + fade);
    gain.gain.setValueAtTime(1, Math.max(when + fade, end - fade));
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
    if (!running || !buffer || !ctx || ctx.state !== 'running') return;
    const horizon = ctx.currentTime + buffer.duration;
    while (nextAt < horizon) {
      const step = schedule(Math.max(nextAt, ctx.currentTime + 0.03));
      if (step <= nextAt) break;
      nextAt = step;
    }
  }

  function begin() {
    if (!wanted || running) return;
    running = true;
    const now = ctx.currentTime;
    master.gain.cancelScheduledValues(now);
    master.gain.setValueAtTime(master.gain.value, now);
    master.gain.linearRampToValueAtTime(VOLUME, now + 0.6);
    nextAt = now + 0.05;
    keepAhead();
    timer = window.setInterval(keepAhead, 400);
    button.dataset.audio = 'playing';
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
    nextAt = 0;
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
