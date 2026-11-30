import { ApiError } from '@viaucloudy/api-client';
import { RESTRICTED_PROFILE_DETAILS } from '@viaucloudy/contracts';
import { describe, expect, it } from 'vitest';
import { isRestrictedProfileError } from './errors';

describe('isRestrictedProfileError', () => {
  const message = 'The admin dashboard is not available on a restricted profile. Switch to another profile first.';

  it('recognises the 403 a restricted profile session gets (by details, not by message)', () => {
    expect(isRestrictedProfileError(new ApiError(403, 'forbidden', message, { ...RESTRICTED_PROFILE_DETAILS }))).toBe(true);
    expect(isRestrictedProfileError(new ApiError(403, 'forbidden', 'Anything', { reason: 'restricted_profile' }))).toBe(true);
  });

  it('ignores other refusals and other errors', () => {
    expect(isRestrictedProfileError(new ApiError(403, 'forbidden', message))).toBe(false);
    expect(isRestrictedProfileError(new ApiError(403, 'forbidden', 'Admin access required'))).toBe(false);
    expect(isRestrictedProfileError(new ApiError(403, 'forbidden', 'x', { reason: 'other' }))).toBe(false);
    expect(isRestrictedProfileError(new ApiError(403, 'forbidden', 'x', null))).toBe(false);
    expect(isRestrictedProfileError(new ApiError(403, 'profile_required', 'x', { ...RESTRICTED_PROFILE_DETAILS }))).toBe(false);
    expect(isRestrictedProfileError(new Error(message))).toBe(false);
    expect(isRestrictedProfileError({ code: 'forbidden', details: RESTRICTED_PROFILE_DETAILS })).toBe(false);
    expect(isRestrictedProfileError(null)).toBe(false);
  });
});
