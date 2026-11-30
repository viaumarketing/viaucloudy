import { MARK_BOUNDS, MARK_PATH } from '@/components/brand/logo-paths';
import { cn } from '@/lib/cn';
import { SceneArt } from './brand-art';

/**
 * Original device illustrations for the "watch everywhere" section: CSS device frames around an SVG miniature of
 * the streaming app (billboard + rows), drawn with the generated brand art. Purely decorative (aria-hidden): the
 * captions next to them carry the meaning.
 */

type ScreenLayout = 'wide' | 'laptop' | 'tablet' | 'tall';

const VIEWBOX: Record<ScreenLayout, [number, number]> = {
  wide: [320, 180],
  laptop: [320, 200],
  tablet: [320, 240],
  tall: [180, 380],
};

const BILLBOARD: Record<ScreenLayout, number> = { wide: 96, laptop: 110, tablet: 132, tall: 170 };
const COLUMNS: Record<ScreenLayout, number> = { wide: 6, laptop: 6, tablet: 5, tall: 3 };

function Mark({ x, y, size, fillId }: { x: number; y: number; size: number; fillId: string }) {
  const w = MARK_BOUNDS.x1 - MARK_BOUNDS.x0;
  const scale = size / w;
  return (
    <path
      d={MARK_PATH}
      fill={`url(#${fillId})`}
      fillRule="evenodd"
      transform={`translate(${x - MARK_BOUNDS.x0 * scale} ${y - MARK_BOUNDS.y0 * scale}) scale(${scale})`}
    />
  );
}

/** A tiny streaming-app screen: top bar, billboard and rows of abstract titles. */
function AppScreen({ layout, seed }: { layout: ScreenLayout; seed: number }) {
  const [w, h] = VIEWBOX[layout];
  const tall = layout === 'tall';
  const bar = tall ? 22 : 18;
  const billboardH = BILLBOARD[layout];
  const gap = tall ? 6 : 5;
  const cols = COLUMNS[layout];
  const pad = 10;
  const tileW = (w - pad * 2 - gap * (cols - 1)) / cols;
  const tileH = tileW * 1.5;
  const rows = tall ? 2 : 1;
  const rowY = billboardH + (tall ? 18 : 14);
  const prefix = `vc-device-${layout}-${seed}`;

  return (
    <svg viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="xMidYMin slice" className="block h-full w-full">
      <defs>
        {/* Ids are unique per screen: four devices share the page, and duplicate ids are invalid. */}
        <linearGradient id={`${prefix}-mark`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#4C8DFF" />
          <stop offset="1" stopColor="#9B6BFF" />
        </linearGradient>
        <linearGradient id={`${prefix}-fade`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0.35" stopColor="#07090F" stopOpacity="0" />
          <stop offset="1" stopColor="#07090F" stopOpacity="1" />
        </linearGradient>
      </defs>
      <rect width={w} height={h} fill="#07090F" />
      <svg x="0" y="0" width={w} height={billboardH} viewBox={`0 0 ${w} ${billboardH}`}>
        <SceneArt seed={seed} width={w} height={billboardH} idPrefix={`${prefix}-bb`} />
      </svg>
      <rect y={billboardH * 0.35} width={w} height={billboardH * 0.65 + 1} fill={`url(#${prefix}-fade)`} />
      {/* Top bar */}
      <Mark x={pad} y={6} size={tall ? 16 : 13} fillId={`${prefix}-mark`} />
      {!tall &&
        [0, 1, 2].map((i) => (
          <rect key={i} x={pad + 24 + i * 22} y={9} width={16} height={3} rx={1.5} fill="#F4F6FB" opacity="0.55" />
        ))}
      <circle cx={w - pad - 4} cy={bar / 2 + 1} r={4} fill="#9B6BFF" opacity="0.9" />
      {/* Billboard title + buttons */}
      <rect x={pad} y={billboardH - (tall ? 46 : 38)} width={w * (tall ? 0.55 : 0.32)} height={tall ? 9 : 7} rx={2} fill="#F4F6FB" />
      <rect x={pad} y={billboardH - (tall ? 32 : 27)} width={w * (tall ? 0.7 : 0.4)} height={3} rx={1.5} fill="#A7B0C4" opacity="0.8" />
      <rect x={pad} y={billboardH - (tall ? 22 : 19)} width={tall ? 46 : 34} height={tall ? 12 : 10} rx={2.5} fill="#F4F6FB" />
      <rect x={pad + (tall ? 51 : 38)} y={billboardH - (tall ? 22 : 19)} width={tall ? 46 : 34} height={tall ? 12 : 10} rx={2.5} fill="#F4F6FB" opacity="0.22" />
      {/* Rows */}
      {Array.from({ length: rows }, (_, r) => {
        const y = rowY + r * (tileH + 16);
        return (
          <g key={r}>
            <rect x={pad} y={y - 9} width={tall ? 50 : 40} height={3} rx={1.5} fill="#F4F6FB" opacity="0.7" />
            {Array.from({ length: cols }, (_, c) => {
              const x = pad + c * (tileW + gap);
              const tileSeed = seed * 13 + r * 5 + c + 3;
              return (
                <svg
                  key={c}
                  x={x}
                  y={y}
                  width={tileW}
                  height={tileH}
                  viewBox="0 0 200 300"
                  preserveAspectRatio="xMidYMid slice"
                >
                  <SceneArt seed={tileSeed} width={200} height={300} idPrefix={`${prefix}-t${r}${c}`} />
                </svg>
              );
            })}
          </g>
        );
      })}
    </svg>
  );
}

const bezel = 'bg-[#0d111c] ring-1 ring-white/10 shadow-[0_30px_80px_-30px_rgb(0_0_0_/_0.9)]';

export function TvIllustration({ seed = 4, className }: { seed?: number; className?: string }) {
  return (
    <div aria-hidden="true" className={cn('flex flex-col items-center', className)}>
      <div className={cn('w-full rounded-[1.1rem] p-[1.6%]', bezel)}>
        <div className="aspect-video overflow-hidden rounded-[0.6rem]">
          <AppScreen layout="wide" seed={seed} />
        </div>
      </div>
      <div className="h-[6%] min-h-3 w-[7%] bg-gradient-to-b from-[#1a2133] to-[#0d111c]" />
      <div className="h-2 w-[34%] rounded-full bg-gradient-to-r from-transparent via-[#232c42] to-transparent" />
    </div>
  );
}

export function LaptopIllustration({ seed = 9, className }: { seed?: number; className?: string }) {
  return (
    <div aria-hidden="true" className={cn('flex flex-col items-center', className)}>
      <div className={cn('w-[86%] rounded-t-[0.9rem] p-[2.2%] pb-[3%]', bezel)}>
        <div className="aspect-[16/10] overflow-hidden rounded-[0.35rem]">
          <AppScreen layout="laptop" seed={seed} />
        </div>
      </div>
      <div
        className="h-3 w-full rounded-b-[0.9rem] bg-gradient-to-b from-[#2a3247] to-[#141a28] ring-1 ring-white/10 sm:h-4"
        style={{ clipPath: 'polygon(3% 0, 97% 0, 100% 100%, 0 100%)' }}
      />
    </div>
  );
}

export function TabletIllustration({ seed = 2, className }: { seed?: number; className?: string }) {
  return (
    // Percentage padding is relative to the parent's width: the bezel sits inside a wrapper that takes the size.
    <div aria-hidden="true" className={className}>
      <div className={cn('rounded-[1.4rem] p-[3.2%]', bezel)}>
        <div className="aspect-[4/3] overflow-hidden rounded-[0.8rem]">
          <AppScreen layout="tablet" seed={seed} />
        </div>
      </div>
    </div>
  );
}

export function PhoneIllustration({ seed = 7, className }: { seed?: number; className?: string }) {
  return (
    <div aria-hidden="true" className={className}>
      <div className={cn('rounded-[18%/8.5%] p-[6%]', bezel)}>
        <div className="relative aspect-[9/19] overflow-hidden rounded-[14%/6.6%]">
          <AppScreen layout="tall" seed={seed} />
          <span className="absolute top-[1.6%] left-1/2 h-[2.2%] w-[28%] -translate-x-1/2 rounded-full bg-[#0d111c]" />
        </div>
      </div>
    </div>
  );
}
