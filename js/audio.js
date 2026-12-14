// Sonidos sintetizados con WebAudio (sin archivos)
export function createAudio() {
  let ctx = null, master = null;
  function ensure() {
    if (!ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      ctx = new AC();
      master = ctx.createGain(); master.gain.value = 0.5; master.connect(ctx.destination);
    }
    if (ctx.state === 'suspended') ctx.resume();
    return ctx;
  }
  function tone(type, f0, f1, dur, vol, delay = 0) {
    const t = ctx.currentTime + delay;
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type; o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(Math.max(1, f1), t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(master); o.start(t); o.stop(t + dur + 0.05);
  }
  function noise(dur, vol, fFrom, fTo) {
    const t = ctx.currentTime;
    const buf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * dur), ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    const s = ctx.createBufferSource(); s.buffer = buf;
    const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.Q.value = 2;
    f.frequency.setValueAtTime(fFrom, t); f.frequency.exponentialRampToValueAtTime(fTo, t + dur);
    const g = ctx.createGain(); g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(f); f.connect(g); g.connect(master); s.start(t);
  }
  let lastHum = 0;
  return {
    unlock() { ensure(); },
    play(name, opts = {}) {
      if (!ensure()) return;
      const p = opts.pitch || 1;
      switch (name) {
        case 'pluck': tone('triangle', 300 * p, 900 * p, 0.25, 0.3); tone('sine', 600 * p, 1800 * p, 0.2, 0.15, 0.03); break;
        case 'seat':  tone('square', 220 * p, 110 * p, 0.12, 0.15); tone('sine', 880 * p, 440 * p, 0.3, 0.2, 0.02); break;
        case 'hum': {
          const now = ctx.currentTime; if (now - lastHum < 0.3) return; lastHum = now;
          tone('sine', 140 * p, 150 * p, 0.6, 0.08); break;
        }
        case 'thunder': {
          const big = !!opts.big;
          noise(0.08, 0.9, 6000, 2000);                 // chasquido inicial
          noise(big ? 3.2 : 1.8, big ? 0.9 : 0.6, 900, 60);   // retumbo
          noise(big ? 2.6 : 1.4, 0.5, 300, 40);
          tone('sine', big ? 55 : 70, 28, big ? 2.5 : 1.4, 0.6);
          if (big) noise(0.1, 0.7, 5000, 1500), setTimeout(() => ctx && noise(2.0, 0.5, 700, 50), 350);
          break;
        }
        case 'crackle':
          for (let i = 0; i < 5; i++) tone('square', 1800 + Math.random() * 2400, 300, 0.04, 0.08, i * 0.035 + Math.random() * 0.02);
          noise(0.25, 0.3, 4000, 1200);
          break;
        case 'surge':
          noise(1.2, 0.5, 200, 4000);
          [261, 329, 392, 523].forEach((f, i) => tone('sawtooth', f, f * 1.01, 1.4, 0.06, i * 0.05));
          tone('sine', 60, 30, 1.0, 0.5);
          break;
      }
    }
  };
}
