/**
 * Safe opening of media files with ffmpeg / ffprobe (library scan and playback share it).
 */

/**
 * Demuxers a library file may be opened with — one for every extension the scanner accepts (library/parser.ts
 * VIDEO_EXTENSIONS): mkv/webm → matroska, mp4/m4v/mov/3gp → mov, ts/m2ts/mts → mpegts, wmv → asf,
 * mpg/mpeg/vob → mpeg (raw elementary streams: mpegvideo), ogv → ogg, avi/divx → avi, flv → flv.
 */
export const SAFE_DEMUXERS: readonly string[] = ['matroska', 'mov', 'avi', 'mpegts', 'asf', 'flv', 'mpeg', 'mpegvideo', 'ogg'];

/**
 * Put before every media input of ffmpeg / ffprobe. A file is opened by content, not by extension: a "movie"
 * that is really a DASH/HLS manifest or a concat script would make the tool fetch the URLs inside it (SSRF from
 * the server) — and `-protocol_whitelist file` alone does not stop the dash demuxer, which opens its fragments
 * outside the whitelist. Restricting the demuxers does: anything else fails with "Format not on whitelist".
 */
export const SAFE_INPUT_ARGS: readonly string[] = ['-protocol_whitelist', 'file', '-format_whitelist', SAFE_DEMUXERS.join(',')];

/**
 * True when ffprobe's `format_name` (e.g. "matroska,webm", "mov,mp4,m4a,3gp,3g2,mj2") is one of SAFE_DEMUXERS.
 * Unknown (null) counts as safe here; the tools refuse other formats themselves.
 */
export function isSafeContainer(formatName: string | null | undefined): boolean {
  if (!formatName) return true;
  return formatName
    .toLowerCase()
    .split(',')
    .some((name) => SAFE_DEMUXERS.includes(name.trim()));
}
