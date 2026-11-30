'use client';

import { Volume1, Volume2, VolumeX } from 'lucide-react';
import { Slider } from 'radix-ui';
import type { ButtonHTMLAttributes, ReactNode, Ref } from 'react';
import { Tooltip } from '@/components/ui';
import { cn } from '@/lib/cn';

export interface ControlButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> {
  /** Accessible name; also the tooltip unless `tooltip` is given. */
  label: string;
  icon: ReactNode;
  tooltip?: ReactNode | false;
  /** Keyboard shortcut shown in the tooltip. */
  shortcut?: string;
  size?: 'md' | 'lg' | 'xl';
  ref?: Ref<HTMLButtonElement>;
}

const SIZES = {
  md: 'size-10 [&_svg]:size-5 sm:size-11 sm:[&_svg]:size-6 2xl:size-13 2xl:[&_svg]:size-7',
  lg: 'size-12 [&_svg]:size-7',
  xl: 'size-16 [&_svg]:size-9 sm:size-20 sm:[&_svg]:size-11',
} as const;

/** Round, borderless control of the player bar (white on video, brand focus ring, tooltip with its shortcut). */
export function ControlButton({
  label,
  icon,
  tooltip,
  shortcut,
  size = 'md',
  className,
  type,
  onClick,
  ...props
}: ControlButtonProps) {
  const button = (
    <button
      type={type ?? 'button'}
      aria-label={label}
      aria-keyshortcuts={shortcut}
      onClick={(event) => {
        onClick?.(event);
        // A mouse click must not leave focus on the button: Space / arrows then belong to the player again
        // (keyboard activation — `detail` 0 — keeps focus where the viewer is).
        if (event.detail > 0) event.currentTarget.blur();
      }}
      className={cn(
        'focus-ring inline-flex shrink-0 items-center justify-center rounded-full text-white transition-[background-color,transform,opacity] duration-150 ease-brand hover:bg-white/12 active:scale-95 disabled:pointer-events-none disabled:opacity-40 data-[state=open]:bg-white/15',
        SIZES[size],
        className,
      )}
      {...props}
    >
      {icon}
    </button>
  );
  if (tooltip === false) return button;
  return (
    <Tooltip
      content={
        tooltip ?? (
          <span className="flex items-center gap-2">
            {label}
            {shortcut && (
              <kbd className="rounded border border-white/20 px-1 font-sans text-[0.6875rem] text-muted">
                {shortcut}
              </kbd>
            )}
          </span>
        )
      }
    >
      {button}
    </Tooltip>
  );
}

export interface VolumeControlProps {
  volume: number;
  muted: boolean;
  onVolumeChange: (volume: number) => void;
  onToggleMute: () => void;
}

/** Mute button + a slider that slides out on hover / focus (pointer devices; touch devices use the hardware keys). */
export function VolumeControl({ volume, muted, onVolumeChange, onToggleMute }: VolumeControlProps) {
  const level = muted ? 0 : volume;
  const Icon = level === 0 ? VolumeX : level < 0.5 ? Volume1 : Volume2;
  return (
    <div className="group/volume flex items-center">
      <ControlButton
        label={muted || volume === 0 ? 'Unmute' : 'Mute'}
        shortcut="M"
        icon={<Icon aria-hidden="true" />}
        onClick={onToggleMute}
      />
      <div className="hidden w-0 overflow-hidden opacity-0 transition-[width,opacity] duration-200 ease-brand group-focus-within/volume:w-24 group-focus-within/volume:opacity-100 group-hover/volume:w-24 group-hover/volume:opacity-100 pointer-fine:flex">
        <Slider.Root
          className="relative mx-2 flex h-8 w-20 touch-none items-center select-none"
          min={0}
          max={100}
          step={5}
          value={[Math.round(level * 100)]}
          onValueChange={([value]) => onVolumeChange((value ?? 0) / 100)}
        >
          <Slider.Track className="relative h-1 grow rounded-full bg-white/30">
            <Slider.Range className="absolute h-full rounded-full bg-white" />
          </Slider.Track>
          <Slider.Thumb
            aria-label="Volume"
            aria-valuetext={`${Math.round(level * 100)}%`}
            className="focus-ring block size-3.5 rounded-full bg-white shadow-[0_0_0_3px_rgb(0_0_0_/_0.25)]"
          />
        </Slider.Root>
      </div>
    </div>
  );
}
