import { execFile } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';
import { createSampleVideo } from './media';

describe('createSampleVideo', () => {
  it('produces a probe-able mkv with tagged audio and subtitles', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'vc-media-'));
    const file = await createSampleVideo(path.join(dir, 'Movie (2020).mkv'), {
      durationSec: 3,
      audioLanguages: ['eng', 'spa'],
      subtitleLanguages: ['eng'],
    });
    const { stdout } = await promisify(execFile)('ffprobe', ['-v', 'error', '-print_format', 'json', '-show_streams', file]);
    const streams = JSON.parse(stdout).streams as Array<{ codec_type: string; tags?: { language?: string } }>;
    expect(streams.filter((s) => s.codec_type === 'audio').map((s) => s.tags?.language)).toEqual(['eng', 'spa']);
    expect(streams.some((s) => s.codec_type === 'subtitle')).toBe(true);
  });
});
