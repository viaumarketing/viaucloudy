import { ApiError } from '@viaucloudy/api-client';
import { SETTINGS_SECRET_MASK, type AdminSettings } from '@viaucloudy/contracts';
import type { SettingsSection } from '../links';

/**
 * Admin → Settings, grouped exactly as the NAS guides describe it (deploy/README.md, deploy/guides/*.md):
 * Metadata, Payments, Email, Transcoding, Legal, General. Pure logic: field definitions, the draft a form edits,
 * validation, and the PATCH body (secrets are never echoed: they are kept, replaced or cleared).
 */

export type FieldKind = 'text' | 'secret' | 'boolean' | 'select' | 'number' | 'textarea' | 'email' | 'url';

export interface SettingField {
  key: string;
  label: string;
  kind: FieldKind;
  description?: string;
  placeholder?: string;
  options?: ReadonlyArray<{ value: string; label: string; description?: string }>;
  min?: number;
  max?: number;
  maxLength?: number;
  /** Returns an error message for a value the API would refuse (secrets: only checked when replaced). */
  validate?: (value: string) => string | null;
  /** Applied before saving (e.g. upper-case country codes). */
  normalize?: (value: string) => string;
}

export interface SettingsSectionDef {
  id: SettingsSection;
  title: string;
  description: string;
  fields: SettingField[];
}

const prefixed = (prefixes: string[], label: string) => (value: string) =>
  prefixes.some((p) => value.startsWith(p)) ? null : `This does not look like a ${label} (it starts with ${prefixes.join(' or ')}).`;

const isHttpUrl = (value: string) => {
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
};

export const SETTINGS_SECTIONS: readonly SettingsSectionDef[] = [
  {
    id: 'metadata',
    title: 'Metadata',
    description: 'Posters, descriptions and episode details come from TMDB and TheTVDB. Enter the keys before you add libraries.',
    fields: [
      {
        key: 'metadata.tmdbApiKey',
        label: 'TMDB API key',
        kind: 'secret',
        description: 'The API Key (32 characters) or the API Read Access Token (starts with eyJ) from themoviedb.org.',
      },
      {
        key: 'metadata.tvdbApiKey',
        label: 'TheTVDB API key',
        kind: 'secret',
        description: 'Optional. Matches TV episodes very reliably. Without it, shows use TMDB.',
      },
      {
        key: 'metadata.tvdbPin',
        label: 'TheTVDB PIN',
        kind: 'secret',
        description: 'Only for a user-supported TheTVDB key: the subscriber PIN.',
      },
      {
        key: 'metadata.language',
        label: 'Metadata language',
        kind: 'text',
        description: 'For titles and descriptions, e.g. en, de or pt-BR. Each library can override it.',
        maxLength: 5,
        validate: (v) => (/^[a-z]{2,3}(-[A-Za-z0-9]{2})?$/.test(v) && v.length <= 5 ? null : 'Use a language code such as en, de or pt-BR.'),
      },
      {
        key: 'metadata.country',
        label: 'Country',
        kind: 'text',
        description: 'For age ratings, e.g. US or DE. Each library can override it.',
        maxLength: 2,
        normalize: (v) => v.toUpperCase(),
        validate: (v) => (/^[A-Za-z]{2}$/.test(v) ? null : 'Use a two-letter country code such as US.'),
      },
      {
        key: 'library.detectMarkers',
        label: 'Find intros and credits',
        kind: 'boolean',
        description:
          'After each scan, find where episodes’ intros and end credits are, for Skip intro and Next episode: from chapter names, else from the theme music episodes share. Markers you set by hand are kept.',
      },
    ],
  },
  {
    id: 'payments',
    title: 'Payments',
    description: 'Sell plans with Stripe. Free plans and complimentary subscriptions work without it.',
    fields: [
      {
        key: 'billing.stripePublishableKey',
        label: 'Publishable key',
        kind: 'text',
        placeholder: 'pk_test_…',
        description: 'Stripe dashboard → Developers → API keys.',
        validate: (v) => (v === '' ? null : prefixed(['pk_'], 'publishable key')(v)),
      },
      {
        key: 'billing.stripeSecretKey',
        label: 'Secret key',
        kind: 'secret',
        placeholder: 'sk_test_…',
        description: 'Gives full access to your Stripe account: never share it.',
        validate: prefixed(['sk_', 'rk_'], 'Stripe secret key'),
      },
      {
        key: 'billing.stripeWebhookSecret',
        label: 'Webhook signing secret',
        kind: 'secret',
        placeholder: 'whsec_…',
        description: 'From the webhook endpoint you created in Stripe for the address below.',
        validate: prefixed(['whsec_'], 'webhook signing secret'),
      },
      {
        key: 'billing.currency',
        label: 'Currency',
        kind: 'text',
        description: 'The default currency for new plans, e.g. usd or eur. Each plan has its own currency.',
        maxLength: 3,
        normalize: (v) => v.toLowerCase(),
        validate: (v) => (/^[a-zA-Z]{3}$/.test(v) ? null : 'Use a 3-letter currency code such as usd or eur.'),
      },
      {
        key: 'billing.automaticTax',
        label: 'Automatic tax',
        kind: 'boolean',
        description: 'Stripe Tax adds sales tax / VAT on Checkout and asks for the billing address. Set up Stripe Tax first.',
      },
    ],
  },
  {
    id: 'email',
    title: 'Email',
    description: 'Password resets and account e-mails. Without a mail server they are only written to the server log.',
    fields: [
      {
        key: 'mail.smtpUrl',
        label: 'SMTP URL',
        kind: 'secret',
        placeholder: 'smtps://user:password@smtp.example.com:465',
        description: 'Your mail server as an address: smtps:// for port 465, smtp:// for 587 (STARTTLS).',
        validate: (v) => (/^smtps?:\/\/.+/.test(v) ? null : 'Start with smtp:// or smtps://, e.g. smtps://user:password@smtp.example.com:465.'),
      },
      {
        key: 'mail.from',
        label: 'Sender',
        kind: 'text',
        placeholder: 'ViauCloudy <no-reply@example.com>',
        description: 'Who e-mails come from. Use an address your mail server may send as.',
        validate: (v) => (v.trim() ? null : 'Enter the sender address.'),
      },
    ],
  },
  {
    id: 'transcoding',
    title: 'Transcoding',
    description: 'How the server converts videos a device cannot play directly.',
    fields: [
      {
        key: 'transcoding.hwAccel',
        label: 'Hardware acceleration',
        kind: 'select',
        description: 'Use the GPU of your NAS for conversions. The device must be passed to the container.',
        options: [
          { value: 'none', label: 'None', description: 'Convert on the CPU' },
          { value: 'vaapi', label: 'VAAPI', description: 'Intel and AMD GPUs' },
          { value: 'qsv', label: 'Quick Sync', description: 'Intel, may be faster on newer CPUs' },
          { value: 'nvenc', label: 'NVENC', description: 'NVIDIA GPUs' },
          { value: 'videotoolbox', label: 'VideoToolbox', description: 'Apple computers' },
        ],
      },
      {
        key: 'transcoding.maxConcurrent',
        label: 'Maximum simultaneous transcodes',
        kind: 'number',
        min: 1,
        max: 32,
        description: 'Beyond this, new streams that need converting are asked to try again shortly. Direct play is not limited.',
      },
      {
        key: 'transcoding.preset',
        label: 'Preset',
        kind: 'select',
        description: 'Faster presets use less CPU for slightly lower quality per bit. Mostly matters without a GPU.',
        options: [
          { value: 'ultrafast', label: 'ultrafast' },
          { value: 'superfast', label: 'superfast' },
          { value: 'veryfast', label: 'veryfast (default)' },
          { value: 'faster', label: 'faster' },
          { value: 'fast', label: 'fast' },
          { value: 'medium', label: 'medium' },
        ],
      },
      {
        key: 'transcoding.allowHevcOutput',
        label: 'HEVC output',
        kind: 'boolean',
        description: 'GPU conversions in HEVC for devices that can play it, at about two thirds of the bitrate. Needs hardware acceleration.',
      },
      {
        key: 'transcoding.alwaysTranscode',
        label: 'Always convert',
        kind: 'boolean',
        description:
          'Never send the original file: every stream is converted to a smaller one at a steady bitrate. Use it when TVs on Wi-Fi keep buffering. Costs more NAS power, so turn on hardware acceleration.',
      },
      {
        key: 'transcoding.alwaysTranscodeMaxQuality',
        label: 'Quality when always converting',
        kind: 'select',
        description: 'The highest quality of those converted streams. Plans and viewers can still pick lower. 1080p suits most TVs and networks.',
        options: [
          { value: '480p', label: '480p', description: 'Up to about 1.5 Mbit/s' },
          { value: '720p', label: '720p', description: 'Up to about 3 Mbit/s' },
          { value: '1080p', label: '1080p (default)', description: 'Up to about 6 Mbit/s' },
          { value: '2160p', label: '4K', description: 'Up to about 16 Mbit/s, heavy for the NAS' },
        ],
      },
    ],
  },
  {
    id: 'legal',
    title: 'Legal',
    description: 'Your own Terms of use and Privacy policy, shown at /legal/terms and /legal/privacy. Write the text here or link to it.',
    fields: [
      {
        key: 'legal.operatorName',
        label: 'Operator name',
        kind: 'text',
        description: 'Your name or company, as the party customers contract with.',
        maxLength: 200,
      },
      {
        key: 'legal.contactEmail',
        label: 'Contact email',
        kind: 'email',
        placeholder: 'help@example.com',
        validate: (v) => (v === '' || /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v) ? null : 'Enter a valid e-mail address, or leave it empty.'),
      },
      {
        key: 'legal.termsMarkdown',
        label: 'Terms of use (Markdown)',
        kind: 'textarea',
        description: 'Markdown such as # Heading, **bold** and lists. When set, it is shown instead of the link.',
        maxLength: 100_000,
      },
      {
        key: 'legal.termsUrl',
        label: 'Terms of use (link)',
        kind: 'url',
        placeholder: 'https://example.com/terms',
        validate: (v) => (v === '' || isHttpUrl(v) ? null : 'Enter a link starting with https:// (or http://).'),
      },
      {
        key: 'legal.privacyMarkdown',
        label: 'Privacy policy (Markdown)',
        kind: 'textarea',
        description: 'What personal data you keep: accounts, watch history, payments via Stripe.',
        maxLength: 100_000,
      },
      {
        key: 'legal.privacyUrl',
        label: 'Privacy policy (link)',
        kind: 'url',
        placeholder: 'https://example.com/privacy',
        validate: (v) => (v === '' || isHttpUrl(v) ? null : 'Enter a link starting with https:// (or http://).'),
      },
    ],
  },
  {
    id: 'general',
    title: 'General',
    description: 'The name of your service and who may sign up.',
    fields: [
      {
        key: 'server.name',
        label: 'Server name',
        kind: 'text',
        maxLength: 60,
        description: 'Shown in the apps, e-mails and the browser tab.',
        validate: (v) => (v.trim() ? null : 'Enter a name.'),
      },
      {
        key: 'registration.open',
        label: 'Registration open',
        kind: 'boolean',
        description: 'Off: only you can create accounts (Users → Add member). Existing members can still sign in.',
      },
    ],
  },
];

export const sectionDef = (id: SettingsSection): SettingsSectionDef =>
  SETTINGS_SECTIONS.find((s) => s.id === id) ?? SETTINGS_SECTIONS[0]!;

/** A secret is kept as it is, replaced with a new value, or cleared. Its value is never shown. */
export interface SecretDraft {
  mode: 'keep' | 'replace' | 'clear';
  value: string;
}

export type DraftValue = string | boolean | SecretDraft;
export type SectionDraft = Record<string, DraftValue>;

export interface FieldState {
  secret: boolean;
  /** Secret has a value (never the value itself). */
  isSet: boolean;
  envOverridden: boolean;
  envVar: string | null;
  readOnly: boolean;
  readOnlyReason: string | null;
}

/** The sender example uses the service's own name (`server.name`), as customers see it in their inbox. */
export function fieldWithBrand(field: SettingField, brandName: string): SettingField {
  return field.key === 'mail.from' ? { ...field, placeholder: `${brandName} <no-reply@example.com>` } : field;
}

export function fieldState(field: SettingField, settings: AdminSettings, isOwner: boolean): FieldState {
  const meta = settings.fields.find((f) => f.key === field.key);
  const secret = field.kind === 'secret' || !!meta?.secret;
  const envOverridden = settings.envOverridden.includes(field.key) || !!meta?.envOverridden;
  const envVar = meta?.envVar ?? null;
  let readOnlyReason: string | null = null;
  if (envOverridden) {
    readOnlyReason = `Set by the environment variable ${envVar ?? 'on the server'}, which wins over this page. Change it in the .env file and restart the server.`;
  } else if (secret && !isOwner) {
    readOnlyReason = 'Only the owner can change secret keys.';
  }
  return {
    secret,
    isSet: secret ? settings.secretsSet.includes(field.key) : false,
    envOverridden,
    envVar,
    readOnly: readOnlyReason !== null,
    readOnlyReason,
  };
}

const asString = (value: unknown): string => (value === null || value === undefined ? '' : String(value));

/** The form's starting point for a section: current values; secrets start as "keep". */
export function initialDraft(section: SettingsSectionDef, settings: AdminSettings): SectionDraft {
  const draft: SectionDraft = {};
  for (const field of section.fields) {
    const value = settings.values[field.key];
    if (field.kind === 'secret') draft[field.key] = { mode: 'keep', value: '' };
    else if (field.kind === 'boolean') draft[field.key] = value === true;
    else draft[field.key] = asString(value);
  }
  return draft;
}

/** Secret drafts whose value was typed: an empty "replace" changes nothing. */
const secretChange = (draft: SecretDraft): string | null => {
  if (draft.mode === 'clear') return '';
  if (draft.mode === 'replace' && draft.value.trim()) return draft.value.trim();
  return null;
};

/** Field errors of a section draft (only fields the user can change). */
export function validateSection(
  section: SettingsSectionDef,
  settings: AdminSettings,
  draft: SectionDraft,
  isOwner: boolean,
): Record<string, string> {
  const errors: Record<string, string> = {};
  for (const field of section.fields) {
    if (fieldState(field, settings, isOwner).readOnly) continue;
    const value = draft[field.key];
    if (field.kind === 'secret') {
      const change = typeof value === 'object' ? secretChange(value) : null;
      if (change && field.validate) {
        const message = field.validate(change);
        if (message) errors[field.key] = message;
      }
      continue;
    }
    if (typeof value !== 'string') continue;
    const text = value.trim();
    if (field.kind === 'number') {
      const n = Number(text);
      if (!/^\d+$/.test(text) || n < (field.min ?? -Infinity) || n > (field.max ?? Infinity)) {
        errors[field.key] = `Use a whole number from ${field.min} to ${field.max}.`;
      }
      continue;
    }
    if (field.maxLength && text.length > field.maxLength) {
      errors[field.key] = `Use at most ${field.maxLength.toLocaleString('en')} characters.`;
      continue;
    }
    const message = field.validate?.(text);
    if (message) errors[field.key] = message;
  }
  return errors;
}

/**
 * PATCH body for a section: only changed, editable fields. Secrets are sent only when replaced (the new value)
 * or cleared (''); the mask is never sent back. Env-overridden and owner-only fields are left out.
 */
export function buildSettingsPatch(
  section: SettingsSectionDef,
  settings: AdminSettings,
  draft: SectionDraft,
  isOwner: boolean,
): Record<string, unknown> {
  const patch: Record<string, unknown> = {};
  for (const field of section.fields) {
    const state = fieldState(field, settings, isOwner);
    if (state.readOnly) continue;
    const value = draft[field.key];
    const current = settings.values[field.key];
    if (field.kind === 'secret') {
      const change = typeof value === 'object' ? secretChange(value) : null;
      if (change === null) continue;
      if (change === '' && !state.isSet) continue;
      if (change === SETTINGS_SECRET_MASK) continue;
      patch[field.key] = change;
    } else if (field.kind === 'boolean') {
      if (typeof value === 'boolean' && value !== (current === true)) patch[field.key] = value;
    } else if (typeof value === 'string') {
      const text = field.normalize ? field.normalize(value.trim()) : value.trim();
      if (field.kind === 'number') {
        if (Number(text) !== Number(current)) patch[field.key] = Number(text);
      } else if (text !== asString(current)) {
        patch[field.key] = text;
      }
    }
  }
  return patch;
}

/** Server refusals → messages per field (400 invalid values, 409 env-overridden keys). */
export function settingsServerErrors(error: unknown): Record<string, string> {
  if (!(error instanceof ApiError)) return {};
  const details = (error.details ?? {}) as {
    invalid?: Array<{ key?: unknown; issues?: Array<{ message?: unknown }> }>;
    envOverridden?: unknown;
  };
  const out: Record<string, string> = {};
  if (error.code === 'validation_failed' && Array.isArray(details.invalid)) {
    for (const item of details.invalid) {
      if (typeof item.key !== 'string') continue;
      const message = item.issues?.find((i) => typeof i.message === 'string')?.message;
      out[item.key] = typeof message === 'string' ? `Not accepted: ${message}` : 'This value is not accepted.';
    }
  }
  if (error.code === 'conflict' && Array.isArray(details.envOverridden)) {
    for (const key of details.envOverridden) {
      if (typeof key === 'string') out[key] = 'Set by an environment variable on the server: change it there.';
    }
  }
  return out;
}

/** `${publicUrl}/api/v1/billing/webhook` — the endpoint URL to enter in Stripe. */
export const webhookUrl = (publicUrl: string): string => `${publicUrl.replace(/\/+$/, '')}/api/v1/billing/webhook`;
