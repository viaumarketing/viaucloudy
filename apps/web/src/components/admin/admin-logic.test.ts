import { ApiError } from '@vyntrix/api-client';
import type { SystemInfo } from '@vyntrix/contracts';
import { describe, expect, it } from 'vitest';
import { systemInfo } from '../../../test/access-fixtures';
import { ADMIN_IDS, makeAdminInvite, makeAdminPlan, makeAdminStats, makeAdminTitleDetail, makeBasicPlan, makeLibrary } from './admin.fixtures';
import { auditTargetHref } from './audit/audit-view';
import { moveItem } from './collections/title-picker';
import { attentionItems } from './dashboard/attention';
import { refusalMessage } from './errors';
import {
  AUDIT_ACTION_FILTERS,
  auditActionLabel,
  auditActionTone,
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
import {
  emptyInviteForm,
  formatAccessDays,
  formatInviteUses,
  inviteName,
  inviteStatusStyle,
  toCreateInviteInput,
  validateInviteForm,
} from './invites/invite-form';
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
  activePlans,
  emptyPlanForm,
  formatAccountCount,
  planToForm,
  preferredPlanId,
  slugify,
  toCreatePlanInput,
  toUpdatePlanInput,
  validatePlanForm,
} from './plans/plan-form';
import { parseTitleFilters, titleFiltersToApi, titleFiltersToQuery } from './titles/title-filters';
import { parseGenres, titleFormToPatch, titleToForm, validateTitleForm } from './titles/title-form';
import { commonFolder } from './titles/title-media-files';
import { adminUsersWaitingHref, formatProvider, grantEndFromDateInput, matchesAccessFilter, staffPermissions } from './users/user-rules';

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
    expect(auditActionLabel('custom.thing_happened')).toBe('Custom thing happened');
    expect(jobInfo('library.scan').label).toBe('Library scans');
    expect(jobInfo('some.queue')).toEqual({ label: 'some.queue', description: null });
    expect(shortenPath('/media/Movies')).toBe('/media/Movies');
    expect(shortenPath(`/volume1/${'x'.repeat(80)}/Movies`, 20)).toBe(`…${'x'.repeat(12)}/Movies`);
  });

  it('names access, invite and access level actions in plain words, with no billing left', () => {
    expect(auditActionLabel('subscription.grant')).toBe('Access given');
    expect(auditActionLabel('subscription.revoke')).toBe('Access taken away');
    expect(auditActionLabel('plan.create')).toBe('Access level created');
    expect(auditActionLabel('plan.update')).toBe('Access level updated');
    expect(auditActionLabel('plan.delete')).toBe('Access level deleted');
    expect(auditActionLabel('invite.create')).toBe('Invite link created');
    expect(auditActionLabel('invite.revoke')).toBe('Invite link revoked');
    expect(auditActionLabel('invite.redeem')).toBe('Joined with an invite link');
    expect(auditActionTone('invite.revoke')).toBe('warning');
    expect(auditActionTone('session.token_reuse')).toBe('danger');
    expect(AUDIT_ACTION_FILTERS.map((f) => f.value)).toContain('invite');
    expect(AUDIT_ACTION_FILTERS.map((f) => f.value)).not.toContain('billing');
    expect(jobInfo('access.expire').label).toBe('End expired access');
    expect(jobInfo('billing.reconcile')).toEqual({ label: 'billing.reconcile', description: null });
  });

  it('links audit targets to their admin page', () => {
    expect(auditTargetHref({ targetType: 'user', targetId: 'u1' })).toBe('/admin/users/u1');
    expect(auditTargetHref({ targetType: 'invite', targetId: 'i1' })).toBe('/admin/invites');
    expect(auditTargetHref({ targetType: 'plan', targetId: 'p1' })).toBe('/admin/plans');
    expect(auditTargetHref({ targetType: 'device', targetId: 'd1' })).toBeNull();
    expect(auditTargetHref({ targetType: 'user', targetId: null })).toBeNull();
  });
});

describe('access level form', () => {
  it('validates like the API (name, short id, limits, libraries)', () => {
    const values = { ...emptyPlanForm(), name: 'Family', slug: 'Family Level', maxStreams: '0', maxProfiles: '11' };
    expect(Object.keys(validatePlanForm(values)).sort()).toEqual(['maxProfiles', 'maxStreams', 'slug']);
    expect(validatePlanForm({ ...emptyPlanForm(), name: 'X', slug: 'x', restrictLibraries: true })).toHaveProperty('libraryIds');
    expect(validatePlanForm({ ...emptyPlanForm(), name: 'X', slug: 'x', downloadsEnabled: true, maxDownloadDevices: '0' })).toHaveProperty(
      'maxDownloadDevices',
    );
    expect(validatePlanForm({ ...emptyPlanForm(), name: 'Friends', slug: 'friends' })).toEqual({});
  });

  it('only lets an active level be the default for new sign-ups', () => {
    const base = { ...emptyPlanForm(), name: 'Family', slug: 'family' };
    expect(validatePlanForm({ ...base, isDefault: true })).toEqual({});
    expect(validatePlanForm({ ...base, isDefault: true, isActive: false })).toEqual({ isDefault: 'Only an active level can be the default.' });
    expect(toCreatePlanInput({ ...base, isDefault: true })).toMatchObject({ isDefault: true, isActive: true });
    expect(toCreatePlanInput({ ...base, isDefault: true, isActive: false })).toMatchObject({ isDefault: false, isActive: false });
  });

  it('builds the create request (no prices) and short ids from names', () => {
    expect(slugify('Movies & More!')).toBe('movies-more');
    expect(slugify('Économie')).toBe('economie');
    const input = toCreatePlanInput({ ...emptyPlanForm(3), name: ' Family ', slug: 'family', downloadsEnabled: false, maxDownloadDevices: '3' });
    expect(input).toEqual({
      slug: 'family',
      name: 'Family',
      description: null,
      maxStreams: 2,
      maxProfiles: 5,
      maxQuality: '1080p',
      downloadsEnabled: false,
      maxDownloadDevices: 0,
      restrictLibraries: false,
      libraryIds: [],
      isActive: true,
      isDefault: false,
      sortOrder: 3,
    });
  });

  it('sends only what changed', () => {
    const plan = makeAdminPlan();
    expect(toUpdatePlanInput(plan, planToForm(plan))).toEqual({});
    expect(toUpdatePlanInput(plan, { ...planToForm(plan), maxStreams: '4', isDefault: true })).toEqual({ maxStreams: 4, isDefault: true });
    const restricted = toUpdatePlanInput(plan, { ...planToForm(plan), restrictLibraries: true, libraryIds: [ADMIN_IDS.movies] });
    expect(restricted).toEqual({ restrictLibraries: true, libraryIds: [ADMIN_IDS.movies] });
    // Deactivating the default level also stops it being the default.
    const defaultPlan = makeAdminPlan({ isDefault: true });
    expect(toUpdatePlanInput(defaultPlan, { ...planToForm(defaultPlan), isActive: false })).toEqual({ isActive: false, isDefault: false });
  });

  it('counts accounts and picks the level a form starts with', () => {
    expect(formatAccountCount(3)).toBe('3 accounts');
    expect(formatAccountCount(1)).toBe('1 account');
    expect(formatAccountCount(0)).toBe('No accounts');
    const family = makeAdminPlan();
    const friends = makeBasicPlan();
    expect(activePlans([family, friends]).map((p) => p.name)).toEqual(['Friends', 'Family']);
    expect(preferredPlanId([family, friends])).toBe(ADMIN_IDS.basicPlan); // the default level
    expect(preferredPlanId([family, makeBasicPlan({ isDefault: false })])).toBe(ADMIN_IDS.basicPlan); // first active
    expect(preferredPlanId([family, makeBasicPlan({ isActive: false })])).toBe(ADMIN_IDS.standardPlan);
    expect(preferredPlanId([makeAdminPlan({ isActive: false })])).toBe('');
  });

  it('shows the server’s own reason when it refuses a change', () => {
    expect(refusalMessage(new ApiError(400, 'validation_failed', 'An inactive level cannot be the default'))).toBe(
      'An inactive level cannot be the default.',
    );
    expect(refusalMessage(new ApiError(409, 'conflict', 'Another level was made the default meanwhile; reload and try again'))).toBe(
      'Another level was made the default meanwhile; reload and try again.',
    );
    // Schema refusals list field issues (shown at the fields): the generic wording instead of "Request validation failed".
    expect(refusalMessage(new ApiError(400, 'validation_failed', 'Request validation failed', [{ instancePath: '/name', message: 'x' }]))).toMatch(
      /not valid/,
    );
    expect(refusalMessage(new ApiError(404, 'not_found', 'Access level not found'), { not_found: 'Gone.' })).toBe('Gone.');
  });
});

describe('invite links', () => {
  it('starts with one person, a 14-day link and access without an end date', () => {
    const values = emptyInviteForm(ADMIN_IDS.standardPlan);
    expect(validateInviteForm(values)).toEqual({});
    expect(toCreateInviteInput(values)).toEqual({ planId: ADMIN_IDS.standardPlan, note: null, maxUses: 1, expiresInDays: 14, accessDays: null });
  });

  it('validates like the API and leaves out what is switched off', () => {
    const bad = { ...emptyInviteForm(), maxUses: '101', expiresInDays: '0', noEndDate: false, accessDays: '4000', note: 'x'.repeat(121) };
    expect(Object.keys(validateInviteForm(bad)).sort()).toEqual(['accessDays', 'expiresInDays', 'maxUses', 'note', 'planId']);
    const open = { ...emptyInviteForm(ADMIN_IDS.basicPlan), note: ' Mom ', maxUses: '5', neverExpires: true, expiresInDays: '0', noEndDate: false, accessDays: '30' };
    expect(validateInviteForm(open)).toEqual({});
    expect(toCreateInviteInput(open)).toEqual({ planId: ADMIN_IDS.basicPlan, note: 'Mom', maxUses: 5, expiresInDays: null, accessDays: 30 });
  });

  it('describes uses, access length, status and name', () => {
    const invite = makeAdminInvite();
    expect(formatInviteUses(invite)).toBe('1 of 5');
    expect(formatAccessDays(null)).toBe('No end date');
    expect(formatAccessDays(1)).toBe('1 day');
    expect(formatAccessDays(30)).toBe('30 days');
    expect(inviteStatusStyle('used_up')).toEqual({ label: 'Used up', variant: 'info' });
    expect(inviteStatusStyle('revoked').label).toBe('Revoked');
    expect(inviteName(invite)).toBe('Grandma');
    expect(inviteName(makeAdminInvite({ note: null }))).toBe('Family invite');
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

  it('filters by access on the client (staff never wait for access)', () => {
    const sub = { id: 's', planId: ADMIN_IDS.standardPlan, planName: 'Family', status: 'active' as const, provider: 'manual' as const, currentPeriodEnd: null };
    expect(matchesAccessFilter({ role: 'user', subscription: null }, 'none')).toBe(true);
    expect(matchesAccessFilter({ role: 'admin', subscription: null }, 'none')).toBe(false);
    expect(matchesAccessFilter({ role: 'user', subscription: sub }, 'none')).toBe(false);
    expect(matchesAccessFilter({ role: 'user', subscription: sub }, 'with')).toBe(true);
    expect(matchesAccessFilter({ role: 'user', subscription: null }, 'any')).toBe(true);
    expect(adminUsersWaitingHref()).toBe('/admin/users?access=none');
    expect(formatProvider('manual')).toBe('Given');
    expect(formatProvider('free')).toBe('Default level');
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
  const system: SystemInfo = systemInfo({ name: 'Cloud Nine', metadata: { tmdb: false, tvdb: false } });
  it('lists problems before open setup steps, and nothing it cannot know yet', () => {
    expect(attentionItems({})).toEqual([]);
    const items = attentionItems({
      system,
      libraries: [makeLibrary({ scan: { ...makeLibrary().scan, lastSummary: { libraryId: ADMIN_IDS.movies, filesSeen: 3, filesAdded: 0, filesUpdated: 0, filesMissing: 0, titlesAdded: 0, errors: 2, durationMs: 10 } } })],
      jobs: [{ name: 'library.scan', queued: 0, active: 0, failed: 4, completed: 1, lastCompletedAt: null }],
      hasFailedTitles: true,
    });
    expect(items.map((i) => i.id)).toEqual(['failed-titles', `scan-errors-${ADMIN_IDS.movies}`, 'failed-jobs', 'metadata-keys']);
    expect(attentionItems({ libraries: [] })[0]).toMatchObject({ id: 'no-libraries', href: '/admin/libraries?add=1' });
    // The operator's server name, not the software's.
    expect(attentionItems({ libraries: [], system })[0]?.description).toBe(
      'Point Cloud Nine at your movie and TV folders. The first scan starts right away.',
    );
  });

  it('asks the owner to give access to people who are waiting, first', () => {
    expect(attentionItems({ stats: makeAdminStats() })).toEqual([]);
    const one = attentionItems({ stats: makeAdminStats({ access: { ...makeAdminStats().access, waiting: 1 } }) });
    expect(one[0]).toMatchObject({ id: 'waiting-for-access', kind: 'problem', title: '1 person is waiting for access', href: '/admin/users?access=none' });
    const stats = makeAdminStats({
      access: { ...makeAdminStats().access, waiting: 3 },
      library: { ...makeAdminStats().library, unmatchedTitles: 2 },
    });
    expect(attentionItems({ stats }).map((i) => i.title)).toEqual(['3 people are waiting for access', '2 unmatched titles']);
  });
});
