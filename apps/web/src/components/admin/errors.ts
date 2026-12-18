import { ApiError } from '@vyntrix/api-client';
import { describeError } from '@/lib/errors';

/**
 * Why the server refused a change, for refusals it explains in its own words (an inactive access level cannot be
 * the default or be used for an invite, a short id is taken …). Other errors get the usual wording; `overrides`
 * replace it per error code, as with `describeError`.
 */
export function refusalMessage(error: unknown, overrides: Partial<Record<string, string>> = {}): string {
  if (error instanceof ApiError && !Object.hasOwn(overrides, error.code)) {
    // Schema refusals carry a list of field issues (shown at the fields) and a generic message.
    const explained = (error.code === 'validation_failed' || error.code === 'conflict') && !Array.isArray(error.details);
    const message = error.message.trim();
    if (explained && message) return /[.!?]$/.test(message) ? message : `${message}.`;
  }
  return describeError(error, overrides).message;
}
