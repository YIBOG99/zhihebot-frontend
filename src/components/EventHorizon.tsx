import { useEffect, useRef, useState } from 'react';
import { Pause, Play } from 'lucide-react';

/** Coordinates follow the 1120 × 840 poster so the moving disk stays on its axis. */
export function EventHorizon() {
  const surface = useRef<HTMLCanvasElement>(null);
  const elapsed = useRef(0);
  const [paused, setPaused] = useState(false);
  useEffect(() => {
    const canvas = surface.current;
    const context = canvas?.getContext('2d');
    if (!canvas || !context) return;
    const motion = matchMedia('(prefers-reduced-motion: reduce)');
    let visible = false;
    let frame = 0;
    let previous = 0;
    const stars = Array.from({ length: 64 }, (_, i) => ({
      x: (i * 617.3) % 1120, y: (i * 277.9) % 840, phase: i * 2.4,
    }));
    function paint(now: number) {
      frame = requestAnimationFrame(paint);
      if (now - previous < 32) return;
      elapsed.current += previous ? Math.min(now - previous, 80) / 1000 : 0;
      const time = elapsed.current;
      previous = now;
      const ctx = context!;
      ctx.clearRect(0, 0, 1120, 840);
      for (const star of stars) {
        ctx.fillStyle = `rgba(190,214,255,${.48 + .3 * Math.sin(time + star.phase)})`;
        ctx.fillRect((star.x + time * 2) % 1120, star.y, 1.8, 1.8);
      }
      ctx.save();
      ctx.translate(571, 412);
      ctx.rotate(-.243);
      ctx.lineCap = 'round';
      for (let i = 0; i < 56; i++) {
        const radius = 142 + (i * 37) % 122;
        const angle = time * (155 / radius) + i * 2.4;
        const front = Math.sin(angle) >= 0;
        if (!front && Math.abs(Math.cos(angle) * radius) < 125) continue;
        ctx.strokeStyle = i % 3 === 0 ? 'rgba(157,225,255,.74)' : 'rgba(235,198,255,.55)';
        ctx.lineWidth = i % 4 === 0 ? 2.8 : 1.4;
        ctx.beginPath();
        ctx.ellipse(0, 0, radius, radius * .21, 0, angle, angle + .13 + i % 5 * .04);
        ctx.stroke();
      }
      ctx.restore();
    }
    function sync() {
      cancelAnimationFrame(frame);
      previous = 0;
      if (visible && !document.hidden && !motion.matches && !paused) frame = requestAnimationFrame(paint);
    }
    const observer = new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; sync(); });
    observer.observe(canvas);
    document.addEventListener('visibilitychange', sync);
    motion.addEventListener('change', sync);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
      document.removeEventListener('visibilitychange', sync);
      motion.removeEventListener('change', sync);
    };
  }, [paused]);

  return <>
    <div className="horizon-scene" aria-hidden="true">
      <img className="horizon-art" src="/visuals/event-horizon.webp" width="1120" height="840" alt="" fetchPriority="high" />
      <canvas ref={surface} width="1120" height="840" />
    </div>
    <button type="button" className="horizon-control" aria-label={paused ? '播放星轨动画' : '暂停星轨动画'}
      onClick={() => setPaused(value => !value)}>{paused ? <Play size={15} /> : <Pause size={15} />}</button>
  </>;
}
