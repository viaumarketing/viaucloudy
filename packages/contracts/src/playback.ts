import { z } from 'zod';
import { Id, IsoDateTime } from './common';
import { HdrFormat, PlaybackMethod, Platform, Quality, TitleType } from './enums';
import { Episode } from './media';

/**
 * Contracts for the `playback` domain. Owned by apps/server/src/modules/playback. See docs/API.md.
 *
 * Flow: POST /playback/start (with the client's decoding capabilities) → PlaybackInfo with a `streamUrl`
 * (direct file or HLS master playlist, authorised by a short-lived `?token=` stream token) → heartbeats every
 * `heartbeatIntervalMs` via POST /playback/{sessionId}/progress → POST /playback/{sessionId}/stop.
 */

/** How often clients send POST /playback/{sessionId}/progress. */
export const PLAYBACK_HEARTBEAT_INTERVAL_MS = 10_000;

const codecName = z.string().trim().toLowerCase().min(1).max(32);

/** Positions / durations in ms. Bounded by the int4 columns they are stored in (~24.8 days). */
export const MAX_MEDIA_MS = 2_147_483_647;
const Millis = z.number().int().min(0).max(MAX_MEDIA_MS);

/**
 * What the client can decode natively. The server uses it to choose direct play (original file), direct stream
 * (HLS remux, video copied) or transcode (HLS, H.264/AAC). Codec names follow ffmpeg: `h264`, `hevc`, `av1`,
 * `vp9`; audio `aac`, `ac3`, `eac3`, `opus`, `mp3`, `flac`. Containers: `mp4`, `mov`, `mkv`, `webm`, `ts`.
 */
export const ClientCapabilities = z.object({
  platform: Platform,
  containers: z.array(codecName).max(32),
  videoCodecs: z.array(codecName).max(32),
  audioCodecs: z.array(codecName).max(32),
  maxResolution: z.object({
    width: z.number().int().min(16).max(16_384),
    height: z.number().int().min(16).max(16_384),
  }),
  /** HDR formats the display + decoder handle. Missing/empty = SDR only (HDR sources are tone-mapped). */
  hdr: z.array(HdrFormat).max(8).default([]),
  supportsHls: z.boolean(),
  supportsDirectPlay: z.boolean(),
  /** Upper bound for the stream bitrate (e.g. a "data saver" setting or measured bandwidth). */
  maxBitrateKbps: z.number().int().min(200).max(1_000_000).optional(),
});
export type ClientCapabilities = z.infer<typeof ClientCapabilities>;
export type ClientCapabilitiesInput = z.input<typeof ClientCapabilities>;

/**
 * A subtitle track choice. `id` is the `id` of an entry of `PlaybackInfo.subtitleTracks`
 * (embedded tracks: `"e<streamIndex>"`, external sidecar files: their UUID).
 */
export const SubtitleSelection = z.object({
  kind: z.enum(['embedded', 'external']),
  id: z.string().trim().min(1).max(64),
});
export type SubtitleSelection = z.infer<typeof SubtitleSelection>;

/** POST /playback/start */
export const StartPlaybackRequest = z.object({
  titleId: Id,
  /** Shows: the episode to play. Omitted → the profile's "next up" episode (resume / next / first). */
  episodeId: Id.optional(),
  /** A specific version (edition / quality). Omitted → best file within the plan's quality. */
  mediaFileId: Id.optional(),
  /** Omitted → resume point from watch progress (unless completed), else 0. */
  startPositionMs: Millis.optional(),
  /** ffprobe stream index of the audio track (`PlaybackInfo.audioTracks[].index`). Omitted → profile language / default. */
  audioStreamIndex: z.number().int().min(0).optional(),
  /** `null` = subtitles off. Omitted → profile subtitle language, else forced subtitles in the audio language. */
  subtitle: SubtitleSelection.nullable().optional(),
  /** Viewer-requested cap (never above the plan's `maxQuality`). */
  maxQuality: Quality.optional(),
  capabilities: ClientCapabilities,
});
export type StartPlaybackRequest = z.infer<typeof StartPlaybackRequest>;
export type StartPlaybackInput = z.input<typeof StartPlaybackRequest>;

export const PlaybackAudioTrack = z.object({
  /** ffprobe stream index — send it back as `audioStreamIndex`. */
  index: z.number().int(),
  language: z.string().nullable(),
  /** Display label, e.g. "English · 5.1 (AC3)" or the track title ("Director's commentary"). */
  label: z.string(),
  codec: z.string(),
  channels: z.number().int(),
  isDefault: z.boolean(),
});
export type PlaybackAudioTrack = z.infer<typeof PlaybackAudioTrack>;

export const PlaybackSubtitleTrack = z.object({
  id: z.string(),
  kind: z.enum(['embedded', 'external']),
  language: z.string().nullable(),
  label: z.string(),
  isForced: z.boolean(),
  isHearingImpaired: z.boolean(),
  /** WebVTT URL (absolute path incl. stream token) to side-load; null for image subtitles (PGS/VobSub). */
  url: z.string().nullable(),
  /** Image subtitles cannot be side-loaded: selecting one burns it into the video (forces a transcode). */
  requiresBurnIn: z.boolean(),
});
export type PlaybackSubtitleTrack = z.infer<typeof PlaybackSubtitleTrack>;

/** Skip-intro / skip-credits markers (episodes only; null when unknown). */
export const PlaybackMarkers = z.object({
  introStartMs: z.number().int().nullable(),
  introEndMs: z.number().int().nullable(),
  creditsStartMs: z.number().int().nullable(),
});
export type PlaybackMarkers = z.infer<typeof PlaybackMarkers>;

/** The episode that follows (autoplay / "Next episode" button). */
export const NextEpisode = z.object({
  titleId: Id,
  episodeId: Id,
  seasonNumber: z.number().int(),
  episodeNumber: z.number().int(),
  name: z.string(),
  /** Image key (16:9 still). */
  still: z.string().nullable(),
  runtimeMinutes: z.number().int().nullable(),
  /** "S1:E2" */
  label: z.string(),
});
export type NextEpisode = z.infer<typeof NextEpisode>;

export const PlaybackTitle = z.object({
  id: Id,
  title: z.string(),
  type: TitleType,
  /** Image keys. */
  logo: z.string().nullable(),
  backdrop: z.string().nullable(),
});
export type PlaybackTitle = z.infer<typeof PlaybackTitle>;

export const PlaybackEpisode = Episode.extend({ label: z.string() });
export type PlaybackEpisode = z.infer<typeof PlaybackEpisode>;

/** Response of POST /playback/start and POST /playback/{sessionId}/switch. */
export const PlaybackInfo = z.object({
  sessionId: Id,
  method: PlaybackMethod,
  streamType: z.enum(['hls', 'file']),
  /** Absolute path (`/api/v1/stream/...?token=...`); resolve against the server origin. */
  streamUrl: z.string(),
  /** MIME type of `streamUrl` (`application/vnd.apple.mpegurl`, `video/mp4`, `video/x-matroska` ...). */
  mimeType: z.string(),
  streamToken: z.string(),
  mediaFileId: Id,
  durationMs: z.number().int(),
  startPositionMs: z.number().int(),
  /** Output quality bucket of the stream. */
  quality: Quality,
  title: PlaybackTitle,
  episode: PlaybackEpisode.nullable(),
  audioTracks: z.array(PlaybackAudioTrack),
  subtitleTracks: z.array(PlaybackSubtitleTrack),
  selectedAudioIndex: z.number().int().nullable(),
  selectedSubtitleId: z.string().nullable(),
  markers: PlaybackMarkers,
  nextEpisode: NextEpisode.nullable(),
  heartbeatIntervalMs: z.number().int(),
});
export type PlaybackInfo = z.infer<typeof PlaybackInfo>;

/** `details` of 409 `stream_limit_reached`. */
export const StreamLimitDetails = z.object({
  maxStreams: z.number().int(),
  activeSessions: z.array(
    z.object({ deviceName: z.string().nullable(), profileName: z.string(), titleName: z.string() }),
  ),
});
export type StreamLimitDetails = z.infer<typeof StreamLimitDetails>;

export const PlaybackSessionParams = z.object({ sessionId: Id });
export type PlaybackSessionParams = z.infer<typeof PlaybackSessionParams>;

export const PlaybackState = z.enum(['playing', 'paused', 'buffering']);
export type PlaybackState = z.infer<typeof PlaybackState>;

/** POST /playback/{sessionId}/progress (heartbeat). */
export const PlaybackProgressRequest = z.object({
  positionMs: Millis,
  state: PlaybackState,
  bandwidthKbps: z.number().int().min(0).max(10_000_000).optional(),
});
export type PlaybackProgressRequest = z.infer<typeof PlaybackProgressRequest>;

/**
 * Why the server asks the client to halt: `killed_by_admin`, `subscription_ended`, `timeout`, `replaced`
 * (another stream started on this device), `stream_limit_reached` (the plan no longer covers this stream, or a
 * stale stream could not get its slot back), `transcode_limit_reached` (a stale transcode could not get a
 * transcoder back), `device_revoked`, `profile_deleted` ...
 */
export const PlaybackStopInstruction = z.object({ reason: z.string() });
export type PlaybackStopInstruction = z.infer<typeof PlaybackStopInstruction>;

export const PlaybackProgressResponse = z.object({
  ok: z.literal(true),
  stop: PlaybackStopInstruction.optional(),
});
export type PlaybackProgressResponse = z.infer<typeof PlaybackProgressResponse>;

/** POST /playback/{sessionId}/stop */
export const StopPlaybackRequest = z.object({ positionMs: Millis });
export type StopPlaybackRequest = z.infer<typeof StopPlaybackRequest>;

export const StopPlaybackResponse = z.object({
  ok: z.literal(true),
  nextEpisode: NextEpisode.nullable(),
});
export type StopPlaybackResponse = z.infer<typeof StopPlaybackResponse>;

/** POST /playback/{sessionId}/switch — omitted fields keep the current choice. */
export const SwitchPlaybackRequest = z.object({
  audioStreamIndex: z.number().int().min(0).optional(),
  subtitle: SubtitleSelection.nullable().optional(),
  maxQuality: Quality.optional(),
  positionMs: Millis,
});
export type SwitchPlaybackRequest = z.infer<typeof SwitchPlaybackRequest>;

export const NextEpisodeParams = z.object({ titleId: Id });
export type NextEpisodeParams = z.infer<typeof NextEpisodeParams>;

/** GET /playback/next/{titleId}?episodeId= — without `episodeId`: the profile's "next up" episode. */
export const NextEpisodeQuery = z.object({ episodeId: Id.optional() });
export type NextEpisodeQuery = z.infer<typeof NextEpisodeQuery>;

export const NextEpisodeResponse = NextEpisode.nullable();
export type NextEpisodeResponse = z.infer<typeof NextEpisodeResponse>;

/** One locally recorded progress entry (downloads watched offline). */
export const OfflineProgressItem = z.object({
  titleId: Id,
  episodeId: Id.nullable().optional(),
  positionMs: Millis,
  durationMs: Millis,
  /** When the position was recorded on the device; newer server-side progress wins. */
  watchedAt: IsoDateTime,
});
export type OfflineProgressItem = z.infer<typeof OfflineProgressItem>;

/** PUT /playback/progress */
export const OfflineProgressRequest = z.object({ items: z.array(OfflineProgressItem).max(500) });
export type OfflineProgressRequest = z.infer<typeof OfflineProgressRequest>;

// --- Media stream URLs (GET /stream/...) ----------------------------------------------------------------------

/** Every /stream URL carries the stream token. `v` is a cache-buster (playlist generation). */
export const StreamTokenQuery = z.object({
  token: z.string().min(1).max(2048),
  v: z.string().max(16).optional(),
});
export type StreamTokenQuery = z.infer<typeof StreamTokenQuery>;
