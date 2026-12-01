import { ApiError } from '@viaucloudy/api-client';
import { SETTINGS_SECRET_MASK } from '@viaucloudy/contracts';
import { describe, expect, it } from 'vitest';
import { makeSettings } from '../admin.fixtures';
import {
  buildSettingsPatch,
  fieldState,
  fieldWithBrand,
  initialDraft,
  sectionDef,
  SETTINGS_SECTIONS,
  settingsServerErrors,
  validateSection,
  webhookUrl,
  type SecretDraft,
} from './settings-model';

const metadata = sectionDef('metadata');
const payments = sectionDef('payments');
const email = sectionDef('email');
const transcoding = sectionDef('transcoding');
const general = sectionDef('general');

describe('settings sections', () => {
  it('follow the NAS guides: Metadata, Payments, Email, Transcoding, Legal, General with their labels', () => {
    expect(SETTINGS_SECTIONS.map((s) => s.title)).toEqual(['Metadata', 'Payments', 'Email', 'Transcoding', 'Legal', 'General']);
    expect(metadata.fields.map((f) => f.label)).toEqual(['TMDB API key', 'TheTVDB API key', 'TheTVDB PIN', 'Metadata language', 'Country', 'Find intros and credits']);
    expect(payments.fields.map((f) => f.label)).toEqual(['Publishable key', 'Secret key', 'Webhook signing secret', 'Currency', 'Automatic tax']);
    expect(transcoding.fields.map((f) => f.label)).toEqual(['Hardware acceleration', 'Maximum simultaneous transcodes', 'Preset', 'HEVC output', 'Always convert', 'Quality when always converting']);
    expect(transcoding.fields[0]!.options!.map((o) => o.label)).toEqual(['None', 'VAAPI', 'Quick Sync', 'NVENC', 'VideoToolbox']);
    expect(general.fields.map((f) => f.label)).toEqual(['Server name', 'Registration open']);
  });
});

describe('secret handling', () => {
  it('starts every secret as "keep" and never puts a value (or the mask) into the draft', () => {
    const settings = makeSettings({ secretsSet: ['metadata.tmdbApiKey'] });
    const draft = initialDraft(metadata, settings);
    expect(draft['metadata.tmdbApiKey']).toEqual({ mode: 'keep', value: '' });
    expect(JSON.stringify(draft)).not.toContain(SETTINGS_SECRET_MASK);
    expect(buildSettingsPatch(metadata, settings, draft, true)).toEqual({});
  });

  it('sends a replaced secret (trimmed) and nothing for an empty replacement', () => {
    const settings = makeSettings({ secretsSet: ['metadata.tmdbApiKey'] });
    const draft = initialDraft(metadata, settings);
    draft['metadata.tmdbApiKey'] = { mode: 'replace', value: '  new-key  ' } satisfies SecretDraft;
    expect(buildSettingsPatch(metadata, settings, draft, true)).toEqual({ 'metadata.tmdbApiKey': 'new-key' });
    draft['metadata.tmdbApiKey'] = { mode: 'replace', value: '   ' };
    expect(buildSettingsPatch(metadata, settings, draft, true)).toEqual({});
  });

  it('clears a set secret with an empty string, and ignores clearing one that is not set', () => {
    const settings = makeSettings({ secretsSet: ['mail.smtpUrl'] });
    const draft = initialDraft(email, settings);
    draft['mail.smtpUrl'] = { mode: 'clear', value: '' };
    expect(buildSettingsPatch(email, settings, draft, true)).toEqual({ 'mail.smtpUrl': '' });
    const unset = makeSettings();
    expect(buildSettingsPatch(email, unset, { ...initialDraft(email, unset), 'mail.smtpUrl': { mode: 'clear', value: '' } }, true)).toEqual({});
  });

  it('never sends the mask back even if it was pasted', () => {
    const settings = makeSettings({ secretsSet: ['billing.stripeSecretKey'] });
    const draft = { ...initialDraft(payments, settings), 'billing.stripeSecretKey': { mode: 'replace' as const, value: SETTINGS_SECRET_MASK } };
    expect(buildSettingsPatch(payments, settings, draft, true)).toEqual({});
  });

  it('makes secrets read-only for admins who are not the owner (owner-only rule)', () => {
    const settings = makeSettings({ secretsSet: ['metadata.tmdbApiKey'] });
    const field = metadata.fields[0]!;
    expect(fieldState(field, settings, false)).toMatchObject({ secret: true, isSet: true, readOnly: true, readOnlyReason: 'Only the owner can change secret keys.' });
    const draft = { ...initialDraft(metadata, settings), 'metadata.tmdbApiKey': { mode: 'replace' as const, value: 'sneaky' }, 'metadata.language': 'de' };
    expect(buildSettingsPatch(metadata, settings, draft, false)).toEqual({ 'metadata.language': 'de' });
  });

  it('validates replaced secrets by their known prefixes', () => {
    const settings = makeSettings();
    const draft = {
      ...initialDraft(payments, settings),
      'billing.stripeSecretKey': { mode: 'replace' as const, value: 'pk_live_wrong' },
      'billing.stripeWebhookSecret': { mode: 'replace' as const, value: 'whsec_abc' },
    };
    const errors = validateSection(payments, settings, draft, true);
    expect(errors['billing.stripeSecretKey']).toMatch(/sk_ or rk_/);
    expect(errors['billing.stripeWebhookSecret']).toBeUndefined();
  });
});

describe('environment-overridden settings', () => {
  it('are read-only with the variable named, and left out of the patch', () => {
    const settings = makeSettings({
      envOverridden: ['transcoding.hwAccel', 'metadata.tmdbApiKey'],
      secretsSet: ['metadata.tmdbApiKey'],
      values: { 'transcoding.hwAccel': 'vaapi' },
    });
    const hw = transcoding.fields[0]!;
    const state = fieldState(hw, settings, true);
    expect(state).toMatchObject({ envOverridden: true, envVar: 'HW_ACCEL', readOnly: true });
    expect(state.readOnlyReason).toContain('HW_ACCEL');
    const draft = { ...initialDraft(transcoding, settings), 'transcoding.hwAccel': 'nvenc', 'transcoding.maxConcurrent': '2' };
    expect(buildSettingsPatch(transcoding, settings, draft, true)).toEqual({ 'transcoding.maxConcurrent': 2 });
    expect(fieldState(metadata.fields[0]!, settings, true).readOnlyReason).toContain('TMDB_API_KEY');
    expect(state.readOnlyReason).toMatch(/restart the server\.$/);
  });

  it('uses the service’s own name in the sender example', () => {
    const from = email.fields.find((f) => f.key === 'mail.from')!;
    expect(fieldWithBrand(from, 'Cloud Nine').placeholder).toBe('Cloud Nine <no-reply@example.com>');
    const smtp = email.fields.find((f) => f.key === 'mail.smtpUrl')!;
    expect(fieldWithBrand(smtp, 'Cloud Nine')).toBe(smtp);
  });

  it('skips validation of read-only fields', () => {
    const settings = makeSettings({ envOverridden: ['mail.from'], values: { 'mail.from': '' } });
    expect(validateSection(email, settings, initialDraft(email, settings), true)).toEqual({});
  });
});

describe('plain settings', () => {
  it('only sends changed values, normalised (country upper-case, currency lower-case, numbers as numbers)', () => {
    const settings = makeSettings();
    expect(buildSettingsPatch(metadata, settings, { ...initialDraft(metadata, settings), 'metadata.country': 'de ' }, true)).toEqual({ 'metadata.country': 'DE' });
    expect(buildSettingsPatch(payments, settings, { ...initialDraft(payments, settings), 'billing.currency': 'EUR', 'billing.automaticTax': true }, true)).toEqual({
      'billing.currency': 'eur',
      'billing.automaticTax': true,
    });
    expect(buildSettingsPatch(general, settings, { ...initialDraft(general, settings), 'server.name': '  Cloud Nine ' }, true)).toEqual({});
  });

  it('validates numbers, codes, links and e-mail addresses', () => {
    const settings = makeSettings();
    expect(validateSection(transcoding, settings, { ...initialDraft(transcoding, settings), 'transcoding.maxConcurrent': '0' }, true)).toHaveProperty(
      'transcoding.maxConcurrent',
    );
    expect(validateSection(metadata, settings, { ...initialDraft(metadata, settings), 'metadata.language': 'english' }, true)).toHaveProperty('metadata.language');
    const legal = sectionDef('legal');
    const errors = validateSection(legal, settings, { ...initialDraft(legal, settings), 'legal.termsUrl': 'javascript:alert(1)', 'legal.contactEmail': 'nope' }, true);
    expect(Object.keys(errors).sort()).toEqual(['legal.contactEmail', 'legal.termsUrl']);
    expect(validateSection(general, settings, { ...initialDraft(general, settings), 'server.name': ' ' }, true)).toHaveProperty('server.name');
  });

  it('maps server refusals to fields', () => {
    const invalid = new ApiError(400, 'validation_failed', 'Invalid setting values', {
      invalid: [{ key: 'billing.currency', issues: [{ message: 'Expected a 3-letter ISO-4217 currency code' }] }],
    });
    expect(settingsServerErrors(invalid)).toEqual({ 'billing.currency': 'Not accepted: Expected a 3-letter ISO-4217 currency code' });
    const env = new ApiError(409, 'conflict', 'env', { envOverridden: ['mail.from'] });
    expect(settingsServerErrors(env)['mail.from']).toMatch(/environment variable/);
    expect(settingsServerErrors(new Error('x'))).toEqual({});
  });

  it('builds the Stripe webhook address from the public URL', () => {
    expect(webhookUrl('https://watch.example.com/')).toBe('https://watch.example.com/api/v1/billing/webhook');
  });
});
