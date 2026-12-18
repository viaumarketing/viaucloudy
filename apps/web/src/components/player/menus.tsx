'use client';

import { formatQuality } from '@vyntrix/app-core';
import type {
  PlaybackAudioTrack,
  PlaybackMethod,
  PlaybackSubtitleTrack,
  Quality,
} from '@vyntrix/contracts';
import { QUALITY_ORDER } from '@vyntrix/contracts';
import { Check, Gauge, MessageSquareText, Settings2 } from 'lucide-react';
import { DropdownMenu as RadixMenu } from 'radix-ui';
import { useRef, type ReactNode } from 'react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Spinner,
} from '@/components/ui';
import { cn } from '@/lib/cn';
import { ControlButton } from './controls';

const itemClass =
  'relative flex cursor-pointer select-none items-center gap-2.5 rounded-md py-2 pr-3 pl-8 text-sm text-fg outline-none transition-colors data-[disabled]:pointer-events-none data-[disabled]:opacity-40 data-[highlighted]:bg-white/8';

const contentClass =
  'max-h-[min(26rem,var(--radix-dropdown-menu-content-available-height))] overflow-y-auto bg-surface-elevated/97';

function RadioItem({
  value,
  children,
  description,
  disabled,
}: {
  value: string;
  children: ReactNode;
  description?: ReactNode;
  disabled?: boolean;
}) {
  return (
    <RadixMenu.RadioItem value={value} disabled={disabled} className={itemClass}>
      <RadixMenu.ItemIndicator className="absolute left-2.5 flex">
        <Check className="size-4 text-primary" aria-hidden="true" />
      </RadixMenu.ItemIndicator>
      <span className="flex min-w-0 flex-col">
        {/* Wrapped, not cut: track names carry the part that tells them apart at the end ("… (5.1, AC-3)"). */}
        <span className="[overflow-wrap:anywhere]">{children}</span>
        {description && <span className="text-xs text-subtle">{description}</span>}
      </span>
    </RadixMenu.RadioItem>
  );
}

function GroupLabel({ children }: { children: ReactNode }) {
  return <DropdownMenuLabel className="pt-2">{children}</DropdownMenuLabel>;
}

interface MenuShellProps {
  label: string;
  shortcut?: string;
  icon: ReactNode;
  onOpenChange: (open: boolean) => void;
  busy?: boolean;
  disabled?: boolean;
  className?: string;
  contentClassName?: string;
  children: ReactNode;
}

function MenuShell({
  label,
  shortcut,
  icon,
  onOpenChange,
  busy,
  disabled,
  className,
  contentClassName,
  children,
}: MenuShellProps) {
  // Opened with the mouse / a finger: focus does not go back to the button on close, so the player's shortcuts
  // (Space, arrows) keep working. Opened with the keyboard: it does.
  const openedByPointer = useRef(false);
  return (
    <DropdownMenu onOpenChange={onOpenChange}>
      <DropdownMenuTrigger
        asChild
        disabled={disabled}
        onPointerDown={() => {
          openedByPointer.current = true;
        }}
        onKeyDown={() => {
          openedByPointer.current = false;
        }}
      >
        <ControlButton
          label={label}
          shortcut={shortcut}
          className={className}
          aria-busy={busy || undefined}
          icon={busy ? <Spinner size="md" label={null} /> : icon}
        />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        side="top"
        align="end"
        sideOffset={12}
        aria-label={label}
        className={cn(contentClass, contentClassName)}
        onCloseAutoFocus={(event) => {
          if (openedByPointer.current) event.preventDefault();
        }}
      >
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

// ---- audio & subtitles ---------------------------------------------------------------------------------------

export interface TracksMenuProps {
  audioTracks: PlaybackAudioTrack[];
  subtitleTracks: PlaybackSubtitleTrack[];
  selectedAudioIndex: number | null;
  selectedSubtitleId: string | null;
  switching: boolean;
  onSelectAudio: (index: number) => void;
  onSelectSubtitle: (id: string | null) => void;
  onOpenChange: (open: boolean) => void;
}

/** Audio language + subtitles, side by side on wide screens. */
export function TracksMenu({
  audioTracks,
  subtitleTracks,
  selectedAudioIndex,
  selectedSubtitleId,
  switching,
  onSelectAudio,
  onSelectSubtitle,
  onOpenChange,
}: TracksMenuProps) {
  const both = audioTracks.length > 1;
  return (
    <MenuShell
      label="Audio and subtitles"
      shortcut="C"
      icon={<MessageSquareText aria-hidden="true" />}
      onOpenChange={onOpenChange}
      busy={switching}
      contentClassName={cn(both ? 'w-[min(32rem,calc(100vw-2rem))]' : 'w-64')}
    >
      <div className={cn('grid gap-x-2', both && 'sm:grid-cols-2')}>
        {audioTracks.length > 0 && (
          <div>
            <GroupLabel>Audio</GroupLabel>
            <RadixMenu.RadioGroup
              value={selectedAudioIndex === null ? '' : String(selectedAudioIndex)}
              onValueChange={(value) => onSelectAudio(Number(value))}
            >
              {audioTracks.map((track) => (
                <RadioItem key={track.index} value={String(track.index)}>
                  {track.label}
                </RadioItem>
              ))}
            </RadixMenu.RadioGroup>
            {!both && <DropdownMenuSeparator />}
          </div>
        )}
        <div>
          <GroupLabel>Subtitles</GroupLabel>
          <RadixMenu.RadioGroup
            value={selectedSubtitleId ?? 'off'}
            onValueChange={(value) => onSelectSubtitle(value === 'off' ? null : value)}
          >
            <RadioItem value="off">Off</RadioItem>
            {subtitleTracks.map((track) => (
              <RadioItem
                key={track.id}
                value={track.id}
                description={track.requiresBurnIn ? 'Shown in the picture (re-encodes the video)' : undefined}
              >
                {track.label}
              </RadioItem>
            ))}
          </RadixMenu.RadioGroup>
          {subtitleTracks.length === 0 && (
            <p className="px-2.5 pt-1 pb-2 text-xs text-subtle">No subtitles for this video.</p>
          )}
        </div>
      </div>
    </MenuShell>
  );
}

// ---- speed & quality -----------------------------------------------------------------------------------------

export const PLAYBACK_RATES = [0.5, 0.75, 1, 1.25, 1.5, 2] as const;

export const rateLabel = (rate: number) => (rate === 1 ? 'Normal' : `${rate}×`);

function SpeedItems({ rate, onSelect }: { rate: number; onSelect: (rate: number) => void }) {
  return (
    <RadixMenu.RadioGroup value={String(rate)} onValueChange={(value) => onSelect(Number(value))}>
      {PLAYBACK_RATES.map((r) => (
        <RadioItem key={r} value={String(r)}>
          {rateLabel(r)}
        </RadioItem>
      ))}
    </RadixMenu.RadioGroup>
  );
}

export type QualityChoice = 'auto' | Quality;

export interface QualityMenuModel {
  /** What the viewer picked (Auto = the best the account's access level and this device allow). */
  choice: QualityChoice;
  /** Choices besides Auto, best first (the title's qualities, capped by the access level). */
  options: Quality[];
  /** Quality of the stream playing now. */
  current: Quality | null;
  method: PlaybackMethod | null;
  /** The access level's ceiling, when it is below the title's best file. */
  planCap: Quality | null;
  planName: string | null;
}

const METHOD_LABEL: Record<PlaybackMethod, string> = {
  direct_play: 'original file',
  direct_stream: 'original video, repackaged',
  transcode: 'converted for this device',
};

/** Auto + the qualities of the title (up to the access level's maximum), best first. */
export function qualityOptions(available: readonly Quality[], planMax: Quality | null): Quality[] {
  const cap = planMax ? QUALITY_ORDER.indexOf(planMax) : QUALITY_ORDER.length - 1;
  return [...new Set(available)]
    .filter((q) => QUALITY_ORDER.indexOf(q) <= cap)
    .sort((a, b) => QUALITY_ORDER.indexOf(b) - QUALITY_ORDER.indexOf(a));
}

function QualityItems({
  model,
  onSelect,
}: {
  model: QualityMenuModel;
  onSelect: (choice: QualityChoice) => void;
}) {
  return (
    <>
      <RadixMenu.RadioGroup value={model.choice} onValueChange={(value) => onSelect(value as QualityChoice)}>
        <RadioItem
          value="auto"
          description={model.current ? `Best for this device · now ${formatQuality(model.current)}` : 'Best for this device'}
        >
          Auto
        </RadioItem>
        {model.options.map((q) => (
          <RadioItem key={q} value={q}>
            {formatQuality(q, 'long')}
          </RadioItem>
        ))}
      </RadixMenu.RadioGroup>
      {(model.current || model.planCap) && (
        <>
          <DropdownMenuSeparator />
          <div className="grid gap-1 px-2.5 pt-1 pb-2 text-xs text-subtle">
            {model.current && model.method && (
              <p>
                Playing {formatQuality(model.current)} · {METHOD_LABEL[model.method]}
              </p>
            )}
            {model.planCap && (
              <p>
                {model.planName ? `Your ${model.planName} plan` : 'Your plan'} streams up to{' '}
                {formatQuality(model.planCap, 'long')}.
              </p>
            )}
          </div>
        </>
      )}
    </>
  );
}

export function SpeedMenu({
  rate,
  onSelect,
  onOpenChange,
  className,
}: {
  rate: number;
  onSelect: (rate: number) => void;
  onOpenChange: (open: boolean) => void;
  className?: string;
}) {
  return (
    <MenuShell
      label="Playback speed"
      icon={<Gauge aria-hidden="true" />}
      onOpenChange={onOpenChange}
      className={className}
      contentClassName="w-44"
    >
      <GroupLabel>Speed</GroupLabel>
      <SpeedItems rate={rate} onSelect={onSelect} />
    </MenuShell>
  );
}

/** Compact badge of the quality button (the menu and its label name the exact quality). */
const QUALITY_BADGE: Record<Quality, string> = { '2160p': '4K', '1080p': 'HD', '720p': 'HD', '480p': 'SD' };

export function QualityMenu({
  model,
  switching,
  onSelect,
  onOpenChange,
  className,
}: {
  model: QualityMenuModel;
  switching: boolean;
  onSelect: (choice: QualityChoice) => void;
  onOpenChange: (open: boolean) => void;
  className?: string;
}) {
  const badge = model.current ? QUALITY_BADGE[model.current] : 'Auto';
  return (
    <MenuShell
      label={`Quality: ${model.choice === 'auto' ? 'Auto' : formatQuality(model.choice)}`}
      icon={
        <span className="rounded border-2 border-current px-1 text-[0.625rem] leading-3 font-extrabold tracking-wide">
          {badge}
        </span>
      }
      onOpenChange={onOpenChange}
      busy={switching}
      className={cn('[&_svg]:size-5', className)}
      contentClassName="w-72"
    >
      <GroupLabel>Quality</GroupLabel>
      <QualityItems model={model} onSelect={onSelect} />
    </MenuShell>
  );
}

/** Phones: speed and quality in one menu. */
export function SettingsMenu({
  rate,
  onSelectRate,
  quality,
  onSelectQuality,
  switching,
  onOpenChange,
  className,
}: {
  rate: number;
  onSelectRate: (rate: number) => void;
  quality: QualityMenuModel;
  onSelectQuality: (choice: QualityChoice) => void;
  switching: boolean;
  onOpenChange: (open: boolean) => void;
  className?: string;
}) {
  return (
    <MenuShell
      label="Playback settings"
      icon={<Settings2 aria-hidden="true" />}
      onOpenChange={onOpenChange}
      busy={switching}
      className={className}
      contentClassName="w-72"
    >
      <GroupLabel>Quality</GroupLabel>
      <QualityItems model={quality} onSelect={onSelectQuality} />
      <DropdownMenuSeparator />
      <GroupLabel>Speed</GroupLabel>
      <SpeedItems rate={rate} onSelect={onSelectRate} />
    </MenuShell>
  );
}
