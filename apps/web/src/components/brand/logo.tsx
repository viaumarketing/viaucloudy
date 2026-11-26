'use client';

import { useId } from 'react';
import { cn } from '@/lib/cn';
import { LOCKUP, MARK_BOUNDS, MARK_PATH, WORDMARK } from './logo-paths';

const BRAND = ['#4C8DFF', '#9B6BFF'] as const;
const WORD_STOPS = { dark: ['#6AA1FF', '#B38BFF'], light: ['#3A75E0', '#7C4DFF'] } as const;
const WORD_SOLID = { dark: '#F4F6FB', light: '#07090F' } as const;

export interface LogoProps {
  /** `full` = mark + wordmark, `mark` = cloud only, `wordmark` = text only. */
  variant?: 'full' | 'mark' | 'wordmark';
  /** Background the logo sits on (the product UI is dark). */
  tone?: 'dark' | 'light';
  /** Single-colour rendering (e.g. `currentColor` on a coloured surface). */
  mono?: string;
  /** Accessible name; set `decorative` when visible text next to it already names the brand. */
  title?: string;
  decorative?: boolean;
  className?: string;
}

/** The ViauCloudy logo (cloud-play mark + outlined Plus Jakarta Sans wordmark). Size it with height classes. */
export function Logo({
  variant = 'full',
  tone = 'dark',
  mono,
  title = 'ViauCloudy',
  decorative,
  className,
}: LogoProps) {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const markGrad = `vc-mark-${uid}`;
  const wordGrad = `vc-word-${uid}`;
  const a11y = decorative ? { 'aria-hidden': true as const } : { role: 'img', 'aria-label': title };

  const mark = <path fill={mono ?? `url(#${markGrad})`} fillRule="evenodd" d={MARK_PATH} />;
  const markDefs = mono ? null : (
    <linearGradient
      id={markGrad}
      gradientUnits="userSpaceOnUse"
      x1={MARK_BOUNDS.x0}
      y1={MARK_BOUNDS.y0}
      x2={MARK_BOUNDS.x1}
      y2={MARK_BOUNDS.y1}
    >
      <stop offset="0" stopColor={BRAND[0]} />
      <stop offset="1" stopColor={BRAND[1]} />
    </linearGradient>
  );
  const [gx1, gy1, gx2, gy2] = WORDMARK.cloudyGradient;
  const word = (
    <>
      {!mono && (
        <defs>
          <linearGradient id={wordGrad} gradientUnits="userSpaceOnUse" x1={gx1} y1={gy1} x2={gx2} y2={gy2}>
            <stop offset="0" stopColor={WORD_STOPS[tone][0]} />
            <stop offset="1" stopColor={WORD_STOPS[tone][1]} />
          </linearGradient>
        </defs>
      )}
      <path fill={mono ?? WORD_SOLID[tone]} d={WORDMARK.viau} />
      <path
        fill={mono ?? `url(#${wordGrad})`}
        transform={`translate(${WORDMARK.cloudyOffset} 0)`}
        d={WORDMARK.cloudy}
      />
    </>
  );

  if (variant === 'mark') {
    const pad = 1;
    const side = MARK_BOUNDS.x1 - MARK_BOUNDS.x0 + pad * 2;
    const cy = (MARK_BOUNDS.y0 + MARK_BOUNDS.y1) / 2;
    return (
      <svg
        viewBox={`${MARK_BOUNDS.x0 - pad} ${cy - side / 2} ${side} ${side}`}
        className={cn('h-8 w-auto shrink-0', className)}
        {...a11y}
      >
        {!decorative && <title>{title}</title>}
        <defs>{markDefs}</defs>
        {mark}
      </svg>
    );
  }

  if (variant === 'wordmark') {
    const b = WORDMARK.bounds;
    const pad = 10;
    return (
      <svg
        viewBox={`${b.x0 - pad} ${b.y0 - pad} ${b.x1 - b.x0 + pad * 2} ${b.y1 - b.y0 + pad * 2}`}
        className={cn('h-6 w-auto shrink-0', className)}
        {...a11y}
      >
        {!decorative && <title>{title}</title>}
        {word}
      </svg>
    );
  }

  return (
    <svg viewBox={LOCKUP.viewBox.join(' ')} className={cn('h-8 w-auto shrink-0', className)} {...a11y}>
      {!decorative && <title>{title}</title>}
      <defs>{markDefs}</defs>
      {mark}
      <g transform={`translate(${LOCKUP.textX} ${LOCKUP.baseline}) scale(${LOCKUP.scale})`}>{word}</g>
    </svg>
  );
}
