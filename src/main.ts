import './styles.css';
import { SoundEngine } from './audio';
import { GameController, parseURLQAConfig } from './sim';
import { GameUI } from './ui';

function bootstrap(): void {
  const appEl = document.getElementById('app');
  if (!appEl) throw new Error('Missing #app container');

  const qaConfig = parseURLQAConfig(window.location.search, import.meta.env.DEV);

  const controller = new GameController({
    seed: new URLSearchParams(window.location.search).has('seed') ? qaConfig.seed : undefined,
    windOverride: qaConfig.windOverride,
    unlockAll: qaConfig.unlockAll,
  });

  if (qaConfig.qaEnabled) {
    window.__BOTTLE_ROCKET_QA__ = controller.createQAHandle();
  }

  const sound = new SoundEngine();
  const ui = new GameUI(appEl, controller);
  const mute = appEl.querySelector<HTMLButtonElement>('#mute')!;
  mute.onclick = () => {
    sound.setMuted(!sound.isMuted());
    mute.textContent = sound.isMuted() ? '取消静音' : '静音';
  };

  // Unlock audio on first user gesture
  const unlockOnce = () => {
    sound.unlock();
    window.removeEventListener('pointerdown', unlockOnce);
    window.removeEventListener('keydown', unlockOnce);
  };
  window.addEventListener('pointerdown', unlockOnce);
  window.addEventListener('keydown', unlockOnce);

  // Initial render
  ui.render(controller.getSnapshot(), 1 / 60);

  // Main animation loop (decoupled: controller steps at 120Hz fixed dt, render/audio consume snapshot)
  let lastTs = performance.now();
  const frame = (now: number) => {
    const dt = Math.min(0.1, Math.max(0.001, (now - lastTs) / 1000));
    lastTs = now;

    const snapshot = controller.update(dt);
    if (snapshot.frameEvents.length > 0) {
      sound.consumeEvents(snapshot.frameEvents);
    }
    ui.render(snapshot, dt);

    requestAnimationFrame(frame);
  };

  requestAnimationFrame(frame);
}

bootstrap();
