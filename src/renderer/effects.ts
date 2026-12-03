// reduceEffects: vervangt blur door een effen, licht doorschijnende kleur.
// Bij "auto" meet de app de framerate en zet de instelling aan als die onder
// 30 fps zakt (twee metingen achter elkaar, om toevalstreffers te negeren).

const SAMPLE_MS = 2000;
const INTERVAL_MS = 60_000;
const MIN_FPS = 30;

function setReduced(on: boolean): void {
  document.documentElement.dataset.reduceEffects = on ? 'true' : 'false';
}

function measureFps(): Promise<number> {
  return new Promise((resolve) => {
    let frames = 0;
    const start = performance.now();
    const tick = (t: number) => {
      frames++;
      if (t - start < SAMPLE_MS) requestAnimationFrame(tick);
      else resolve((frames * 1000) / (t - start));
    };
    requestAnimationFrame(tick);
  });
}

export function setupReduceEffects(setting: 'auto' | boolean): () => void {
  if (setting !== 'auto') {
    setReduced(setting);
    return () => undefined;
  }
  setReduced(false);
  let slowSamples = 0;
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const sample = async () => {
    if (stopped) return;
    // Een verborgen venster tekent niet: dan zegt de meting niets.
    if (document.visibilityState === 'visible') {
      const fps = await measureFps();
      slowSamples = fps < MIN_FPS ? slowSamples + 1 : 0;
      if (slowSamples >= 2) {
        setReduced(true);
        console.info(`[pi-planner] reduceEffects aan: ${fps.toFixed(0)} fps`);
        return; // blijft aan tot de app herstart
      }
    }
    timer = setTimeout(() => void sample(), slowSamples > 0 ? 1000 : INTERVAL_MS);
  };
  timer = setTimeout(() => void sample(), 3000);

  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
  };
}
