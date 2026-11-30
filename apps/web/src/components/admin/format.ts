import type {
  AdminTitleMetadataStatus,
  HdrFormat,
  MediaFileMatchStatus,
  PlaybackMethod,
} from '@viaucloudy/contracts';

/** Display helpers for the admin dashboard (probe info, playback, audit). Pure functions, unit tested. */

const CODECS: Record<string, string> = {
  h264: 'H.264',
  avc: 'H.264',
  hevc: 'HEVC',
  h265: 'HEVC',
  av1: 'AV1',
  vp9: 'VP9',
  vp8: 'VP8',
  mpeg2video: 'MPEG-2',
  mpeg4: 'MPEG-4',
  vc1: 'VC-1',
  aac: 'AAC',
  ac3: 'AC-3',
  eac3: 'E-AC-3',
  dts: 'DTS',
  truehd: 'TrueHD',
  opus: 'Opus',
  flac: 'FLAC',
  mp3: 'MP3',
  vorbis: 'Vorbis',
  pcm_s16le: 'PCM',
};

/** `hevc` → "HEVC", `eac3` → "E-AC-3"; unknown codecs are upper-cased; null → "—". */
export function formatCodec(codec: string | null | undefined): string {
  if (!codec) return '—';
  // The transcoder reports passed-through streams as `copy` / `copy (aac)`.
  const copy = /^copy(?:\s*\((.+)\))?$/i.exec(codec.trim());
  if (copy) return copy[1] ? `${formatCodec(copy[1])} (copied)` : 'Copied';
  return CODECS[codec.toLowerCase()] ?? codec.toUpperCase();
}

/** ffprobe `format_name` → the container people know ("matroska,webm" → MKV). */
export function formatContainer(container: string | null | undefined): string {
  if (!container) return '—';
  const c = container.toLowerCase();
  if (c.includes('matroska')) return 'MKV';
  if (c.includes('mp4') || c.includes('mov')) return 'MP4';
  if (c.includes('mpegts')) return 'MPEG-TS';
  if (c.includes('avi')) return 'AVI';
  if (c.includes('webm')) return 'WebM';
  return c.split(',')[0]!.toUpperCase();
}

/** Short quality name for a frame height. */
export function resolutionLabel(height: number | null | undefined, width?: number | null): string | null {
  if (!height) return null;
  // Wide (cinemascope) frames are short for their class: 1920×800 is still Full HD.
  const w = width ?? 0;
  if (height >= 1700 || w >= 3200) return '4K';
  if (height >= 1000 || w >= 1800) return '1080p';
  if (height >= 700 || w >= 1200) return '720p';
  if (height >= 560) return '576p';
  if (height >= 520) return '540p';
  return '480p';
}

/** "1920×1080 (1080p)"; "—" when unknown. */
export function formatResolution(width: number | null | undefined, height: number | null | undefined): string {
  if (!width || !height) return '—';
  return `${width}×${height} (${resolutionLabel(height, width)})`;
}

const HDR: Record<HdrFormat, string> = {
  sdr: 'SDR',
  hdr10: 'HDR10',
  hdr10plus: 'HDR10+',
  dolby_vision: 'Dolby Vision',
  hlg: 'HLG',
};

export const formatHdr = (hdr: HdrFormat): string => HDR[hdr] ?? hdr;

const METHODS: Record<PlaybackMethod, string> = {
  direct_play: 'Direct play',
  direct_stream: 'Direct stream',
  transcode: 'Transcode',
};

export const formatPlaybackMethod = (method: PlaybackMethod): string => METHODS[method] ?? method;

const HW_ACCEL: Record<string, string> = {
  none: 'Software (CPU)',
  vaapi: 'VAAPI',
  qsv: 'Quick Sync',
  nvenc: 'NVENC',
  videotoolbox: 'VideoToolbox',
};

/** Hardware encoder of a transcode; null / `none` → software. */
export const formatHwAccel = (hwAccel: string | null | undefined): string =>
  HW_ACCEL[(hwAccel ?? 'none').toLowerCase()] ?? hwAccel ?? HW_ACCEL.none!;

/** Transcoder speed relative to real time: 1.234 → "1.2x". */
export function formatSpeed(speed: number | null | undefined): string {
  if (speed === null || speed === undefined || !Number.isFinite(speed)) return '—';
  return `${speed >= 10 ? Math.round(speed) : speed.toFixed(1)}x`;
}

export interface StatusStyle {
  label: string;
  variant: 'success' | 'warning' | 'danger' | 'neutral' | 'info';
}

const METADATA_STATUS: Record<AdminTitleMetadataStatus, StatusStyle> = {
  matched: { label: 'Matched', variant: 'success' },
  unmatched: { label: 'Unmatched', variant: 'warning' },
  failed: { label: 'Failed', variant: 'danger' },
  pending: { label: 'Pending', variant: 'neutral' },
  locked: { label: 'Locked', variant: 'info' },
};

export const metadataStatusStyle = (status: AdminTitleMetadataStatus): StatusStyle =>
  METADATA_STATUS[status] ?? { label: status, variant: 'neutral' };

const FILE_STATUS: Record<MediaFileMatchStatus, StatusStyle> = {
  matched: { label: 'Matched', variant: 'success' },
  unmatched: { label: 'Unmatched', variant: 'warning' },
  pending: { label: 'Pending', variant: 'neutral' },
  ignored: { label: 'Ignored', variant: 'neutral' },
};

export const fileStatusStyle = (status: MediaFileMatchStatus): StatusStyle =>
  FILE_STATUS[status] ?? { label: status, variant: 'neutral' };

/** "en" → "English", "pt-BR" → "Brazilian Portuguese"; unknown codes are returned as they are. */
export function languageName(code: string): string {
  try {
    return new Intl.DisplayNames(['en'], { type: 'language' }).of(code) ?? code;
  } catch {
    return code;
  }
}

/** Scan interval (minutes) in words: 0 → "Never", 360 → "Every 6 hours". */
export function formatScanInterval(minutes: number): string {
  if (minutes <= 0) return 'Never';
  if (minutes % 1440 === 0) return minutes === 1440 ? 'Every day' : `Every ${minutes / 1440} days`;
  if (minutes % 60 === 0) return minutes === 60 ? 'Every hour' : `Every ${minutes / 60} hours`;
  return `Every ${minutes} minutes`;
}

/** Choices for a library's periodic scan (minutes; the API allows 0 or 15..10080). */
export const SCAN_INTERVALS = [0, 15, 30, 60, 180, 360, 720, 1440, 10_080] as const;

const AUDIT_ACTIONS: Record<string, string> = {
  'admin.collection.create': 'Created a collection',
  'admin.collection.update': 'Edited a collection',
  'admin.collection.delete': 'Deleted a collection',
  'admin.episode.update': 'Edited an episode',
  'admin.session.stop': 'Stopped a stream',
  'admin.settings.update': 'Changed settings',
  'admin.title.update': 'Edited a title',
  'admin.user.create': 'Created an account',
  'admin.user.update': 'Edited an account',
  'admin.user.delete': 'Deleted an account',
  'billing.customer_email_sync_failed': 'Stripe e-mail update failed',
  'billing.duplicate_subscription': 'Duplicate Stripe subscription',
  'billing.reconcile_missing': 'Stripe subscription not found',
  'demo.seed': 'Demo data loaded',
  'device.revoke': 'Signed out a device',
  'device.sign_out_all': 'Signed out every device',
  'device_code.approve': 'Approved a TV sign-in',
  'device_code.deny': 'Denied a TV sign-in',
  'library.create': 'Added a library',
  'library.update': 'Edited a library',
  'library.delete': 'Deleted a library',
  'library.scan': 'Started a library scan',
  'library.scan_all': 'Scanned all libraries',
  'media_file.assign': 'Assigned a file',
  'media_file.ignore': 'Ignored a file',
  'metadata.match': 'Fixed a match',
  'metadata.refresh': 'Refreshed metadata',
  'metadata.refresh_all': 'Refreshed all metadata',
  'plan.create': 'Created a plan',
  'plan.update': 'Edited a plan',
  'plan.delete': 'Deleted a plan',
  'profile.delete': 'Deleted a profile',
  'profile.pin_failed': 'Wrong profile PIN',
  'profile.pin_set': 'Set a profile PIN',
  'profile.pin_removed': 'Removed a profile PIN',
  'session.token_reuse': 'Sign-in token reused (session revoked)',
  'subscription.cancel': 'Canceled a subscription',
  'subscription.change_plan': 'Changed plan',
  'subscription.grant': 'Granted a complimentary plan',
  'subscription.resume': 'Resumed a subscription',
  'subscription.revoke': 'Revoked a subscription',
  'subscription.start_free': 'Started a free plan',
  'user.email_change': 'Changed e-mail address',
  'user.login': 'Signed in',
  'user.login_failed': 'Failed sign-in',
  'user.logout': 'Signed out',
  'user.password_change': 'Changed password',
  'user.password_reset': 'Reset password',
  'user.password_reset_requested': 'Requested a password reset',
  'user.register': 'Created an account',
};

/** `admin.user.update` → "Edited an account"; unknown actions → "Admin user update". */
export function auditActionLabel(action: string): string {
  const known = AUDIT_ACTIONS[action];
  if (known) return known;
  const words = action.replace(/[._-]+/g, ' ').trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : action;
}

/** Audit actions that point at a problem (shown in red/amber in the log). */
export function auditActionTone(action: string): 'danger' | 'warning' | 'neutral' {
  if (/token_reuse|duplicate_subscription|reconcile_missing|sync_failed/.test(action)) return 'danger';
  if (/failed|delete|revoke|stop/.test(action)) return 'warning';
  return 'neutral';
}

/** Filter choices for the audit log (dotted prefixes match every action below them). */
export const AUDIT_ACTION_FILTERS: ReadonlyArray<{ value: string; label: string }> = [
  { value: 'admin', label: 'Admin changes' },
  { value: 'library', label: 'Libraries' },
  { value: 'media_file', label: 'Files (assign / ignore)' },
  { value: 'metadata', label: 'Metadata' },
  { value: 'plan', label: 'Plans' },
  { value: 'subscription', label: 'Subscriptions' },
  { value: 'user', label: 'Accounts & sign-ins' },
  { value: 'user.login_failed', label: 'Failed sign-ins' },
  { value: 'device', label: 'Devices' },
  { value: 'profile', label: 'Profiles' },
  { value: 'billing', label: 'Billing problems' },
  { value: 'session', label: 'Security' },
];

const JOBS: Record<string, { label: string; description: string }> = {
  'library.scan': { label: 'Library scans', description: 'Reads the library folders and probes new files.' },
  'library.scheduled-scans': {
    label: 'Scheduled scans',
    description: 'Starts the periodic scan of each library (every 15 minutes it checks which are due).',
  },
  'metadata.refresh-title': {
    label: 'Metadata refresh',
    description: 'Fetches details and artwork for one title from TMDB / TheTVDB.',
  },
  'metadata.refresh-continuing': {
    label: 'Running shows',
    description: 'Daily: new episodes of shows still airing, and titles whose lookup failed.',
  },
  'billing.expire-grants': {
    label: 'Expire complimentary plans',
    description: 'Hourly: ends complimentary subscriptions past their end date.',
  },
  'billing.reconcile': {
    label: 'Stripe reconciliation',
    description: 'Every 6 hours: re-reads live Stripe subscriptions.',
  },
  'playback.reap': {
    label: 'Stream clean-up',
    description: 'Ends streams whose player stopped sending heartbeats.',
  },
};

export const jobInfo = (name: string): { label: string; description: string | null } =>
  JOBS[name] ?? { label: name, description: null };

/** Short elapsed time for scans and jobs: 850 → "under a second", 12_400 → "12 s", 125_000 → "2 min 5 s". */
export function formatElapsed(ms: number): string {
  if (!Number.isFinite(ms) || ms < 1000) return 'under a second';
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return `${seconds} s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return seconds % 60 ? `${minutes} min ${seconds % 60} s` : `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  return minutes % 60 ? `${hours} h ${minutes % 60} min` : `${hours} h`;
}
