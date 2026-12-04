// Yields to the event loop without waiting for the next animation frame, so background
// cave preparation keeps its throughput on machines that only render about once a second.
export function yieldTask() {
  const scheduler = globalThis.scheduler;
  if (typeof scheduler?.yield === 'function') return scheduler.yield();
  if (typeof MessageChannel !== 'function') return new Promise(resolve => setTimeout(resolve, 0));
  return new Promise(resolve => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => { port1.close(); resolve(); };
    port2.postMessage(0);
  });
}

// Background steps call the returned function every few milliseconds. It only yields once the
// slice is spent, and sizes the next slice from how long the browser kept the main thread, so a
// machine that needs a second per frame still advances tens of milliseconds of work per frame.
export function createPacer({ share = .25, min = 4, max = 150, yieldTo = yieldTask, now = () => performance.now() } = {}) {
  let start = now(), budget = min;
  return async () => {
    if (now() - start < budget) return;
    const before = now();
    await yieldTo();
    start = now();
    budget = Math.min(max, Math.max(min, (start - before) * share));
  };
}
