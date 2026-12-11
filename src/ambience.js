const TRACK = 'public/audio/outer-space.mp3';
const VOLUME = 0.38;

function paint(button, on) {
  button.setAttribute('aria-pressed', on ? 'true' : 'false');
  button.title = on
    ? 'Ambient sound is on, at a low volume. Click to turn it off.'
    : 'Play a quiet ambient sound';
}

export function bindSpaceSound(button) {
  localStorage.removeItem('orbita-sound');
  const audio = new Audio(TRACK);
  audio.loop = true;
  audio.preload = 'auto';
  audio.volume = VOLUME;
  let wanted = true;
  paint(button, true);

  function start() {
    if (!wanted) return;
    audio.volume = VOLUME;
    const attempt = audio.play();
    if (attempt && typeof attempt.then === 'function') {
      attempt.then(() => {
        button.dataset.audio = 'playing';
      }).catch(() => {
        button.dataset.audio = 'blocked';
      });
    }
  }

  function stop() {
    audio.pause();
    button.dataset.audio = 'paused';
  }

  function unlock(event) {
    if (event.target && event.target.closest && event.target.closest('#sound-toggle')) return;
    if (!wanted || !audio.paused) return;
    start();
  }

  button.addEventListener('click', () => {
    if (!audio.paused) {
      wanted = false;
      paint(button, false);
      stop();
      return;
    }
    wanted = true;
    paint(button, true);
    start();
  });

  audio.addEventListener('playing', () => {
    window.removeEventListener('pointerdown', unlock, true);
    window.removeEventListener('keydown', unlock, true);
    window.removeEventListener('touchstart', unlock, true);
  });

  window.addEventListener('pointerdown', unlock, true);
  window.addEventListener('keydown', unlock, true);
  window.addEventListener('touchstart', unlock, true);
  start();
}
