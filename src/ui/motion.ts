/** True when the person asked their device for less motion. */
export const calm = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
export const easeOut = (t: number) => 1 - (1 - t) ** 3;

/** Count a number up or down to its new value. */
export function countTo(e: HTMLElement, from: number, to: number) {
  const say = (v: number) => { e.textContent = Math.round(v).toLocaleString('en'); };
  if (calm() || document.hidden || from === to) { say(to); return; }
  const t0 = performance.now(), go = (now: number) => { if (!e.isConnected) return; const t = Math.max(0, Math.min(1, (now - t0) / 550)); say(from + (to - from) * easeOut(t)); if (t < 1) requestAnimationFrame(go); };
  say(from); requestAnimationFrame(go);
}

/** A burst of little bricks in the colours of the build. */
export function celebrate(colors: string[], x: number, y: number) {
  if (calm() || !colors.length) return;
  const box = document.createElement('div'); box.className = 'burst'; box.setAttribute('aria-hidden', 'true'); document.body.append(box);
  for (let i = 0; i < 34; i++) {
    const b = document.createElement('i'), a = -Math.PI / 2 + (Math.random() - 0.5) * 2.4, d = 120 + Math.random() * 240, dx = Math.cos(a) * d, dy = Math.sin(a) * d, r = (Math.random() - 0.5) * 900;
    b.style.cssText = `left:${x}px;top:${y}px;background:${colors[i % colors.length]};width:${10 + (i % 3) * 7}px`; box.append(b);
    b.animate([{ transform: 'translate(-50%,-50%) scale(.3)', opacity: 1 }, { transform: `translate(${dx}px,${dy}px) rotate(${r / 2}deg)`, opacity: 1, offset: 0.45, easing: 'ease-in' }, { transform: `translate(${dx * 1.35}px,${dy + 420}px) rotate(${r}deg)`, opacity: 0 }], { duration: 1500 + Math.random() * 500, easing: 'cubic-bezier(.15,.8,.4,1)', fill: 'forwards' });
  }
  setTimeout(() => box.remove(), 2100);
}
/** A tiny tick on phones that support it. */
export const buzz = (ms = 8) => { try { navigator.vibrate?.(ms); } catch { /* not allowed before the first tap */ } };
