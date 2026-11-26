import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { PlayerAdapter } from '../playback/adapter';
import { useVideoElementAdapter } from './useVideoElementAdapter';

describe('useVideoElementAdapter', () => {
  it('creates one adapter per mounted <video> and keeps it across renders', () => {
    const seen: Array<PlayerAdapter | null> = [];
    function Player({ label }: { label: string }) {
      const video = useVideoElementAdapter();
      seen.push(video.adapter);
      return <video ref={video.ref} aria-label={label} />;
    }
    const { rerender, getByLabelText } = render(<Player label="a" />);
    rerender(<Player label="b" />);
    rerender(<Player label="c" />);
    expect(seen[0]).toBeNull();
    const adapter = seen[1]!;
    expect(adapter).not.toBeNull();
    expect(seen.slice(1).every((a) => a === adapter)).toBe(true);
    expect(seen.length).toBeLessThanOrEqual(4);

    (getByLabelText('c') as HTMLVideoElement).currentTime = 12;
    expect(adapter.getPositionMs()).toBe(12_000);
  });
});
