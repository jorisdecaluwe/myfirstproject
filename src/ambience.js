const VIDEO_ID = '-YUYLbjl7Sk';
const VOLUME = 40;

let engine = null;

function makeNoise(ctx, seconds) {
  const count = Math.floor(seconds * ctx.sampleRate);
  const buffer = ctx.createBuffer(1, count, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < count; i += 1) data[i] = Math.random() * 2 - 1;
  return buffer;
}

function tone(ctx, master, freq, amount) {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = 'sine';
  osc.frequency.value = freq;
  gain.gain.value = amount;
  osc.connect(gain);
  gain.connect(master);
  osc.start();
  return osc;
}

function ensure(ctx) {
  if (engine) return engine;
  const master = ctx.createGain();
  master.gain.value = 0;
  master.connect(ctx.destination);

  const wash = ctx.createBufferSource();
  wash.buffer = makeNoise(ctx, 4);
  wash.loop = true;
  const washFilter = ctx.createBiquadFilter();
  washFilter.type = 'bandpass';
  washFilter.frequency.value = 480;
  washFilter.Q.value = 0.8;
  const washGain = ctx.createGain();
  washGain.gain.value = 0.18;
  wash.connect(washFilter);
  washFilter.connect(washGain);
  washGain.connect(master);
  wash.start();

  tone(ctx, master, 196, 0.055);
  tone(ctx, master, 246.9, 0.035);
  tone(ctx, master, 392, 0.02);

  const breath = ctx.createOscillator();
  const breathGain = ctx.createGain();
  breath.frequency.value = 0.07;
  breathGain.gain.value = 0.035;
  breath.connect(breathGain);
  breathGain.connect(washGain.gain);
  breath.start();

  engine = { ctx, master };
  return engine;
}

function paint(button, on) {
  button.setAttribute('aria-pressed', on ? 'true' : 'false');
  button.title = on
    ? 'Ambient video is on, at a low volume. Click to turn it off.'
    : 'Play the ambient video';
}

function loadYouTube() {
  if (window.YT && window.YT.Player) return Promise.resolve(window.YT);
  return new Promise((resolve, reject) => {
    let done = false;
    const finish = (error) => {
      if (done) return;
      done = true;
      if (error) reject(error);
      else resolve(window.YT);
    };
    const previous = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      if (typeof previous === 'function') previous();
      finish();
    };
    const script = document.createElement('script');
    script.src = 'https://www.youtube.com/iframe_api';
    script.onerror = () => finish(new Error('YouTube did not load'));
    document.head.appendChild(script);
    window.setTimeout(() => finish(new Error('YouTube did not load')), 8000);
  });
}

export function bindSpaceSound(button) {
  localStorage.removeItem('orbita-sound');
  paint(button, true);
  const box = document.querySelector('#ambient');
  const mount = document.querySelector('#ambient-player');
  let wanted = true;
  let player = null;
  let tube = false;
  let synth = false;

  function level(on, live) {
    const now = live.ctx.currentTime;
    const audible = on && live.ctx.state === 'running';
    live.master.gain.cancelScheduledValues(now);
    live.master.gain.setValueAtTime(live.master.gain.value, now);
    live.master.gain.linearRampToValueAtTime(audible ? 0.42 : 0, now + (audible ? 1.6 : 0.4));
    button.dataset.audio = audible ? 'playing' : live.ctx.state;
  }

  function apply(on) {
    wanted = on;
    paint(button, on);
    const AudioContext = window.AudioContext || window.webkitAudioContext;
    if (!AudioContext) return null;
    const ctx = engine ? engine.ctx : new AudioContext();
    const live = ensure(ctx);
    if (!on) {
      level(false, live);
      window.setTimeout(() => {
        if (!wanted && live.ctx.state === 'running') live.ctx.suspend();
      }, 400);
      return live;
    }
    if (live.ctx.state === 'running') {
      level(true, live);
      return live;
    }
    live.ctx.resume().then(() => {
      if (wanted) level(true, live);
    });
    return live;
  }

  function unlock(event) {
    if (event.target && event.target.closest && event.target.closest('#sound-toggle')) return;
    if (!wanted) return;
    if (!synth) {
      if (tube) playTube();
      return;
    }
    const live = apply(true);
    if (live && live.ctx.state === 'running') {
      window.removeEventListener('pointerdown', unlock, true);
      window.removeEventListener('keydown', unlock, true);
      window.removeEventListener('touchstart', unlock, true);
    }
  }

  function playTube() {
    if (!player) return;
    player.setVolume(VOLUME);
    player.unMute();
    player.playVideo();
  }

  function startFallback() {
    if (synth || !wanted) return;
    synth = true;
    tube = false;
    if (box) box.hidden = true;
    apply(true);
  }

  button.addEventListener('click', () => {
    if (!synth) {
      const playing = player && player.getPlayerState && player.getPlayerState() === 1;
      if (playing) {
        wanted = false;
        paint(button, false);
        player.pauseVideo();
        return;
      }
      wanted = true;
      paint(button, true);
      if (player && player.playVideo) playTube();
      return;
    }
    if (wanted && (!engine || engine.ctx.state !== 'running')) {
      apply(true);
      return;
    }
    apply(!wanted);
  });

  window.addEventListener('pointerdown', unlock, true);
  window.addEventListener('keydown', unlock, true);
  window.addEventListener('touchstart', unlock, true);

  loadYouTube().then((YT) => {
    player = new YT.Player(mount, {
      videoId: VIDEO_ID,
      width: 200,
      height: 113,
      playerVars: {
        autoplay: 1,
        loop: 1,
        playlist: VIDEO_ID,
        rel: 0,
        playsinline: 1,
        origin: window.location.origin,
      },
      events: {
        onReady(event) {
          tube = true;
          event.target.setVolume(VOLUME);
          if (wanted) playTube();
        },
        onError() {
          startFallback();
        },
      },
    });
  }).catch(() => startFallback());
}
