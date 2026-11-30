import { describe, expect, it } from 'vitest';
import { clampSeek, formatSeekDelta, nextSeekPreview, SEEK_CHAIN_MS, seekStepMs } from '../src/player/seek';

const MIN = 60_000;

describe('seeking with the remote', () => {
  it('accelerates while presses keep coming in the same direction', () => {
    expect([1, 2, 3, 4, 5, 7, 8, 12, 13].map(seekStepMs)).toEqual([
      10_000, 10_000, 20_000, 20_000, 30_000, 30_000, 60_000, 60_000, 120_000,
    ]);
    let preview = nextSeekPreview(null, 1, 0, 5 * MIN, 60 * MIN);
    expect(preview.targetMs).toBe(5 * MIN + 10_000);
    for (let i = 1; i < 5; i += 1) preview = nextSeekPreview(preview, 1, i * 300, 5 * MIN, 60 * MIN);
    // 10 + 10 + 20 + 20 + 30 s
    expect(preview.targetMs).toBe(5 * MIN + 90_000);
    expect(preview.presses).toBe(5);
    expect(preview.stepMs).toBe(30_000);
  });

  it('starts over at the small step after a pause or a change of direction', () => {
    const first = nextSeekPreview(null, 1, 0, MIN, 10 * MIN);
    const second = nextSeekPreview(first, 1, 100, MIN, 10 * MIN);
    const late = nextSeekPreview(second, 1, 100 + SEEK_CHAIN_MS + 1, MIN, 10 * MIN);
    expect(late.presses).toBe(1);
    const back = nextSeekPreview(second, -1, 200, MIN, 10 * MIN);
    expect(back.presses).toBe(1);
    // Continues from the previewed target, not from the playing position.
    expect(back.targetMs).toBe(second.targetMs - 10_000);
  });

  it('never seeks before the start or past the last second', () => {
    expect(nextSeekPreview(null, -1, 0, 4_000, 60_000).targetMs).toBe(0);
    expect(nextSeekPreview(null, 1, 0, 55_000, 60_000).targetMs).toBe(59_000);
    expect(clampSeek(123_456.7, 0)).toBe(123_457); // unknown duration: no upper bound
  });

  it('describes the jump relative to the playing position', () => {
    expect(formatSeekDelta(90_000, 0)).toBe('+1:30');
    expect(formatSeekDelta(40_000, 60_000)).toBe('−0:20');
  });
});
