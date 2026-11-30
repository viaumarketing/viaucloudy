import { useEffect, useState, type ReactNode } from 'react';

const WIDTH = 1920;
const HEIGHT = 1080;

/** Scale and offsets that fit the 1920 × 1080 design into a viewport (letterboxed, centred). Pure. */
export function stageTransform(viewportWidth: number, viewportHeight: number): { scale: number; x: number; y: number } {
  if (viewportWidth <= 0 || viewportHeight <= 0) return { scale: 1, x: 0, y: 0 };
  const scale = Math.min(viewportWidth / WIDTH, viewportHeight / HEIGHT);
  return {
    scale,
    x: Math.round((viewportWidth - WIDTH * scale) / 2),
    y: Math.round((viewportHeight - HEIGHT * scale) / 2),
  };
}

const read = () => stageTransform(window.innerWidth, window.innerHeight);

/**
 * The app is designed for a fixed 1920 × 1080 canvas: Tizen and webOS lay web apps out at 1920 × 1080 (older
 * webOS models at 1280 × 720), browsers at any size. One transform scales it; nothing else needs to know.
 */
export function Stage({ children }: { children: ReactNode }) {
  const [t, setT] = useState(read);
  useEffect(() => {
    const onResize = () => setT(read());
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  return (
    <div
      className="stage"
      data-testid="stage"
      style={{ transform: `translate(${t.x}px, ${t.y}px) scale(${t.scale})` }}
    >
      {children}
    </div>
  );
}
