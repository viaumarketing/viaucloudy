import { ApiError } from '@viaucloudy/api-client';
import type { SystemInfo } from '@viaucloudy/contracts';
import { describe, expect, it } from 'vitest';
import { ADMIN_IDS, makeAdminPlan, makeAdminTitleDetail, makeLibrary } from './admin.fixtures';
import { auditTargetHref } from './audit/audit-view';
import { moveItem } from './collections/title-picker';
import { attentionItems } from './dashboard/attention';
import {
  auditActionLabel,
  formatCodec,
  formatContainer,
  formatElapsed,
  formatHwAccel,
  formatResolution,
  formatScanInterval,
  formatSpeed,
  jobInfo,
  resolutionLabel,
} from './format';
import { shortenPath } from './libraries/folder-browser-dialog';
import {
  emptyLibraryForm,
  libraryServerError,
  libraryToForm,
  toCreateLibraryRequest,
  toUpdateLibraryRequest,
  validateLibraryForm,
} from './libraries/library-form';
import {
  changesStripePrice,
  emptyPlanForm,
  parsePrice,
  planToForm,
  slugify,
  toCreatePlanInput,
  toUpdatePlanInput,
  validatePlanForm,
} from './plans/plan-form';
import { stripeSyncStatus } from './plans/plans-view';
import { parseTitleFilters, titleFiltersToApi, titleFiltersToQuery } from './titles/title-filters';
import { parseGenres, titleFormToPatch, titleToForm, validateTitleForm } from './titles/title-form';
import { commonFolder } from './titles/title-media-files';
import { grantEndFromDateInput, matchesSubscriptionFilter, staffPermissions } from './users/user-rules';

describe('format helpers', () => {
  it('names codecs, containers and resolutions as people know them', () => {
    expect(formatCodec('hevc')).toBe('HEVC');
    expect(formatCodec('eac3')).toBe('E-AC-3');
    expect(formatCodec('copy (aac)')).toBe('AAC (copied)');
    expect(formatCodec(null)).toBe('—');
    expect(formatContainer('matroska,webm')).toBe('MKV');
    expect(formatContainer('mov,mp4,m4a,3gp,3g2,mj2')).toBe('MP4');
    expect(formatResolution(1920, 1080)).toBe('1920×1080 (1080p)');
    expect(resolutionLabel(800, 1920)).toBe('1080p'); // cinemascope
    expect(resolutionLabel(2160, 3840)).toBe('4K');
    expect(resolutionLabel(540, 960)).toBe('540p');
  });

  it('describes transcodes: hardware acceleration and speed', () => {
    expect(formatHwAccel('qsv')).toBe('Quick Sync');
    expect(formatHwAccel(null)).toBe('Software (CPU)');
    expect(formatSpeed(1.234)).toBe('1.2x');
    expect(formatSpeed(12.6)).toBe('13x');
    expect(formatSpeed(null)).toBe('—');
  });

  it('formats intervals, durations, audit actions and job names', () => {
    expect(formatScanInterval(0)).toBe('Never');
    expect(formatScanInterval(360)).toBe('Every 6 hours');
    expect(formatScanInterval(1440)).toBe('Every day');
    expect(formatScanInterval(45)).toBe('Every 45 minutes');
    expect(formatElapsed(400)).toBe('under a second');
    expect(formatElapsed(125_000)).toBe('2 min 5 s');
    expect(auditActionLabel('subscription.grant')).toBe('Granted a complimentary plan');
    expect(auditActionLabel('custom.thing_happened')).toBe('Custom thing happened');
    expect(jobInfo('library.scan').label).toBe('Library scans');
    expect(jobInfo('some.queue')).toEqual({ label: 'some.queue', description: null });
    expect(shortenPath('/media/Movies')).toBe('/media/Movies');
    expect(shortenPath(`/volume1/${'x'.repeat(80)}/Movies`, 20)).toBe(`…${'x'.repeat(12)}/Movies`);
  });

  it('links audit targets to their admin page', () => {
    expect(auditTargetHref({ targetType: 'user', targetId: 'u1' })).toBe('/admin/users/u1');
    expect(auditTargetHref({ targetType: 'device', targetId: 'd1' })).toBeNull();
    expect(auditTargetHref({ targetType: 'user', targetId: null })).toBeNull();
  });
});

describe('plan form', () => {
  it('parses prices per currency (comma or dot, zero-decimal currencies)', () => {
    expect(parsePrice('7.99', 'usd')).toBe(799);
    expect(parsePrice('7,5', 'eur')).toBe(750);
    expect(parsePrice('8', 'usd')).toBe(800);
    expect(parsePrice('1200', 'jpy')).toBe(1200);
    expect(parsePrice('12.5', 'jpy')).toBeNull();
    expect(parsePrice('7.999', 'usd')).toBeNull();
    expect(parsePrice('-1', 'usd')).toBeNull();
    expect(parsePrice('abc', 'usd')).toBeNull();
  });

  it('validates like the API (slug, price, limits, libraries, features)', () => {
    const values = { ...emptyPlanForm(), name: 'Family', slug: 'Family Plan', price: '', maxStreams: '0', trialDays: '900' };
    const errors = validatePlanForm(values);
    expect(Object.keys(errors).sort()).toEqual(['maxStreams', 'price', 'slug', 'trialDays']);
    expect(validatePlanForm({ ...emptyPlanForm(), name: 'X', slug: 'x', price: '0', restrictLibraries: true })).toHaveProperty('libraryIds');
    expect(validatePlanForm({ ...emptyPlanForm(), name: 'X', slug: 'x', price: '0', downloadsEnabled: true, maxDownloadDevices: '0' })).toHaveProperty(
      'maxDownloadDevices',
    );
    expect(validatePlanForm({ ...emptyPlanForm(), name: 'X', slug: 'x', price: '0', features: Array.from({ length: 21 }, (_, i) => `f${i}`).join('\n') })).toHaveProperty(
      'features',
    );
    expect(validatePlanForm({ ...emptyPlanForm(), name: 'Basic', slug: 'basic', price: '4.99' })).toEqual({});
  });

  it('builds the create request and slugs from names', () => {
    expect(slugify('Movies & More!')).toBe('movies-more');
    expect(slugify('Économie')).toBe('economie');
    const input = toCreatePlanInput({
      ...emptyPlanForm('eur'),
      name: ' Basic ',
      slug: 'basic',
      price: '4,99',
      features: 'One screen\n\n HD \n',
      downloadsEnabled: false,
      maxDownloadDevices: '3',
    });
    expect(input).toMatchObject({ name: 'Basic', priceCents: 499, currency: 'eur', features: ['One screen', 'HD'], maxDownloadDevices: 0, libraryIds: [] });
  });

  it('sends only what changed, and knows when Stripe gets a new price', () => {
    const plan = makeAdminPlan();
    expect(toUpdatePlanInput(plan, planToForm(plan))).toEqual({});
    const patch = toUpdatePlanInput(plan, { ...planToForm(plan), price: '14.49', trialDays: '7' });
    expect(patch).toEqual({ priceCents: 1449, trialDays: 7 });
    expect(changesStripePrice(patch)).toBe(true);
    expect(changesStripePrice({ maxStreams: 3 })).toBe(false);
    const restricted = toUpdatePlanInput(plan, { ...planToForm(plan), restrictLibraries: true, libraryIds: [ADMIN_IDS.movies] });
    expect(restricted).toEqual({ restrictLibraries: true, libraryIds: [ADMIN_IDS.movies] });
  });

  it('describes the Stripe sync status', () => {
    expect(stripeSyncStatus(makeAdminPlan({ priceCents: 0 }), true).label).toMatch(/free/);
    expect(stripeSyncStatus(makeAdminPlan({ stripeProductId: 'prod_1', stripePriceId: 'price_1' }), true)).toMatchObject({ tone: 'success' });
    expect(stripeSyncStatus(makeAdminPlan(), false)).toMatchObject({ tone: 'warning' });
    expect(stripeSyncStatus(makeAdminPlan(), true).label).toMatch(/first sale/);
  });
});

describe('library form', () => {
  it('validates name, folders, language, country and interval', () => {
    const errors = validateLibraryForm({ ...emptyLibraryForm(), language: 'english', country: 'USA', scanIntervalMinutes: 5 });
    expect(Object.keys(errors).sort()).toEqual(['country', 'language', 'name', 'paths', 'scanIntervalMinutes']);
    expect(validateLibraryForm({ ...emptyLibraryForm(), name: 'Movies', paths: ['/media/Movies'] })).toEqual({});
  });

  it('always uses TMDB for movies and sends only changes on edit', () => {
    const create = toCreateLibraryRequest({ ...emptyLibraryForm(), name: ' Movies ', paths: ['/media/Movies'], metadataProvider: 'tvdb', country: 'de' });
    expect(create).toMatchObject({ name: 'Movies', metadataProvider: 'tmdb', country: 'DE' });
    const library = makeLibrary();
    expect(toUpdateLibraryRequest(library, libraryToForm(library))).toEqual({});
    expect(toUpdateLibraryRequest(library, { ...libraryToForm(library), paths: ['/media/Movies', '/media/More'], isEnabled: false })).toEqual({
      paths: ['/media/Movies', '/media/More'],
      isEnabled: false,
    });
  });

  it('explains folder errors from the server', () => {
    expect(libraryServerError(new ApiError(409, 'conflict', 'x'))?.paths).toMatch(/another library/);
    expect(libraryServerError(new ApiError(400, 'validation_failed', 'x', { path: '/etc', reason: 'outside_roots' }))?.paths).toBe(
      '/etc is outside the media folders the server may read (MEDIA_ROOTS).',
    );
    expect(libraryServerError(new ApiError(500, 'internal_error', 'x'))).toBeNull();
  });
});

describe('titles', () => {
  it('reads and writes the table filters in the URL (hidden is its own API flag)', () => {
    const state = parseTitleFilters(new URLSearchParams(`status=hidden&type=show&libraryId=${ADMIN_IDS.shows}&sort=added&q=moon`));
    expect(state).toEqual({ q: 'moon', libraryId: ADMIN_IDS.shows, type: 'show', status: 'hidden', sort: 'added' });
    expect(titleFiltersToApi(state)).toEqual({ q: 'moon', libraryId: ADMIN_IDS.shows, type: 'show', hidden: true, sort: 'added', limit: 50 });
    expect(titleFiltersToApi({ ...state, status: 'unmatched' })).toMatchObject({ status: 'unmatched' });
    expect(titleFiltersToQuery({ ...state, sort: 'title' })).toBe(`q=moon&libraryId=${ADMIN_IDS.shows}&type=show&status=hidden`);
    expect(parseTitleFilters(new URLSearchParams('status=bogus&type=x&libraryId=not-a-uuid&sort=zzz'))).toEqual({
      q: '',
      libraryId: null,
      type: null,
      status: null,
      sort: 'title',
    });
  });

  it('edits metadata: changed fields only, genres de-duplicated, unlock on request', () => {
    const title = makeAdminTitleDetail();
    const form = titleToForm(title);
    expect(form.maturityLevel).toBe('auto'); // PG → 7, as stored
    expect(titleFormToPatch(title, form, { keepLocked: true })).toEqual({});
    expect(parseGenres('Drama, drama , Sci-Fi,,')).toEqual(['Drama', 'Sci-Fi']);
    const patch = titleFormToPatch(title, { ...form, overview: '', genres: 'Drama, Mystery' }, { keepLocked: false });
    expect(patch).toEqual({ overview: null, genres: ['Drama', 'Mystery'], isLocked: false });
  });

  it('keeps a hand-set maturity level when the rating changes, and goes back to automatic', () => {
    const title = makeAdminTitleDetail({ contentRating: 'PG', maturityLevel: 13 });
    const form = titleToForm(title);
    expect(form.maturityLevel).toBe('13');
    expect(titleFormToPatch(title, { ...form, contentRating: 'PG-13' }, { keepLocked: true })).toEqual({ contentRating: 'PG-13', maturityLevel: 13 });
    expect(titleFormToPatch(title, { ...form, maturityLevel: 'auto' }, { keepLocked: true })).toEqual({ contentRating: 'PG' });
    expect(validateTitleForm({ ...form, title: ' ', year: '99' })).toEqual({ title: 'Enter the title.', year: 'Use a year such as 2021.' });
  });

  it('finds the common folder of media files', () => {
    expect(commonFolder(['/media/Shows/A/Season 01/a.mkv', '/media/Shows/A/Season 02/b.mkv'])).toBe('/media/Shows/A');
    expect(commonFolder([])).toBeNull();
  });
});

describe('users', () => {
  const owner = { id: 'o', role: 'owner' as const };
  const admin = { id: 'a', role: 'admin' as const };
  it('applies the staff rules', () => {
    expect(staffPermissions(owner, { id: 'u', role: 'user' })).toMatchObject({ canChangeRole: true, canDisable: true, canDelete: true, reason: null });
    expect(staffPermissions(admin, { id: 'u', role: 'user' })).toMatchObject({ canChangeRole: false, canDisable: true, canDelete: true });
    expect(staffPermissions(admin, { id: 'a2', role: 'admin' })).toMatchObject({ canDisable: false, canDelete: false, reason: 'Only the owner can change other admins.' });
    expect(staffPermissions(owner, { id: 'o', role: 'owner' })).toMatchObject({ canDisable: false, canDelete: false, canChangeRole: false });
    expect(staffPermissions(admin, { id: 'a', role: 'admin' })).toMatchObject({ canDisable: false, canEditName: true });
    expect(staffPermissions(owner, { id: 'a', role: 'admin' })).toMatchObject({ canChangeRole: true, canDelete: true });
  });

  it('filters by subscription on the client', () => {
    expect(matchesSubscriptionFilter(null, 'none')).toBe(true);
    expect(matchesSubscriptionFilter({ provider: 'manual' }, 'manual')).toBe(true);
    expect(matchesSubscriptionFilter({ provider: 'stripe' }, 'manual')).toBe(false);
    expect(matchesSubscriptionFilter({ provider: 'free' }, 'subscribed')).toBe(true);
  });

  it('turns the grant end date into the end of that day, refusing past days', () => {
    const now = new Date(2026, 10, 20, 12, 0, 0);
    expect(grantEndFromDateInput('', now)).toBeNull();
    expect(grantEndFromDateInput('2026-11-19', now)).toBe('past');
    expect(grantEndFromDateInput('2026-02-30', now)).toBe('invalid');
    expect(grantEndFromDateInput('2026-11-20', now)).toBe(new Date(2026, 10, 20, 23, 59, 59).toISOString());
  });
});

describe('collections', () => {
  it('reorders titles', () => {
    expect(moveItem(['a', 'b', 'c'], 2, -1)).toEqual(['a', 'c', 'b']);
    expect(moveItem(['a', 'b', 'c'], 0, -1)).toEqual(['a', 'b', 'c']);
  });
});

describe('needs attention', () => {
  const system = {
    name: 'Cloud Nine',
    version: '1.0.0',
    setupRequired: false,
    registrationOpen: true,
    billing: { enabled: false, publishableKey: null, currency: 'usd' },
    metadata: { tmdb: false, tvdb: false },
    publicUrl: 'https://watch.example.com',
    activationUrl: 'https://watch.example.com/activate',
  };
  it('lists problems before open setup steps, and nothing it cannot know yet', () => {
    expect(attentionItems({})).toEqual([]);
    const items = attentionItems({
      system: system as never,
      libraries: [makeLibrary({ scan: { ...makeLibrary().scan, lastSummary: { libraryId: ADMIN_IDS.movies, filesSeen: 3, filesAdded: 0, filesUpdated: 0, filesMissing: 0, titlesAdded: 0, errors: 2, durationMs: 10 } } })],
      jobs: [{ name: 'library.scan', queued: 0, active: 0, failed: 4, completed: 1, lastCompletedAt: null }],
      hasFailedTitles: true,
    });
    expect(items.map((i) => i.id)).toEqual(['failed-titles', `scan-errors-${ADMIN_IDS.movies}`, 'failed-jobs', 'metadata-keys', 'payments']);
    expect(items.find((i) => i.id === 'payments')?.href).toBe('/admin/settings?section=payments');
    expect(attentionItems({ libraries: [] })[0]).toMatchObject({ id: 'no-libraries', href: '/admin/libraries?add=1' });
    // The operator's server name, not the software's.
    expect(attentionItems({ libraries: [], system: system as SystemInfo })[0]?.description).toBe(
      'Point Cloud Nine at your movie and TV folders. The first scan starts right away.',
    );
  });
});
