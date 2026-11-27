import { AppError, errors } from '../../lib/errors';

const FOREIGN_KEY_VIOLATION = '23503';

/** References a playback row makes to content (as opposed to who is watching: user, profile, device). */
const CONTENT_FK = /_(media_file|title|episode)_id_/;

interface PgDriverError {
  code?: unknown;
  constraint?: unknown;
}

/** The node-postgres error behind a (possibly drizzle-wrapped) query error. */
function driverError(err: unknown): PgDriverError | null {
  let e: unknown = err;
  for (let depth = 0; e && typeof e === 'object' && depth < 4; depth++) {
    if (typeof (e as PgDriverError).code === 'string' && /^[0-9A-Z]{5}$/.test((e as { code: string }).code)) return e as PgDriverError;
    e = (e as { cause?: unknown }).cause;
  }
  return null;
}

/**
 * Maps the foreign-key violation of a playback write that raced a deletion to the error the client should see:
 * the device was signed out, or the account / profile deleted, between authentication and the insert → 401
 * (the client refreshes and finds its session gone); the title / episode / file vanished (rescan, admin delete) →
 * 404. Any other error → null (rethrow it as is).
 */
export function playbackRaceError(err: unknown): AppError | null {
  const pg = driverError(err);
  if (pg?.code !== FOREIGN_KEY_VIOLATION) return null;
  const constraint = typeof pg.constraint === 'string' ? pg.constraint : '';
  if (CONTENT_FK.test(constraint)) return errors.notFound('Title');
  return errors.unauthorized('This device was signed out. Sign in again.');
}

/**
 * For writes on behalf of an existing playback session (heartbeat / stop saving the resume point): a foreign-key
 * violation means what the session refers to (profile, title, episode) was deleted meanwhile, and the session row
 * cascaded away with it → 404 `Playback session`, as the client's next call would get. Else null.
 */
export function playbackGoneError(err: unknown): AppError | null {
  return driverError(err)?.code === FOREIGN_KEY_VIOLATION ? errors.notFound('Playback session') : null;
}
