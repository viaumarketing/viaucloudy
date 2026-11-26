import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from '@viaucloudy/contracts';

/** Client-side checks mirroring the API contract (the server validates again). Return a message or null. */

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function validateEmail(value: string): string | null {
  const email = value.trim();
  if (!email) return 'Enter your email address.';
  if (email.length > 254 || !EMAIL.test(email)) return 'Enter a valid email address, like name@example.com.';
  return null;
}

/** For choosing a password (sign up, reset, setup). */
export function validateNewPassword(value: string): string | null {
  if (!value) return 'Choose a password.';
  if (value.length < PASSWORD_MIN_LENGTH) return `Use at least ${PASSWORD_MIN_LENGTH} characters.`;
  if (value.length > PASSWORD_MAX_LENGTH) return `Use at most ${PASSWORD_MAX_LENGTH} characters.`;
  return null;
}

export function validatePasswordConfirmation(password: string, confirmation: string): string | null {
  if (!confirmation) return 'Enter the password again.';
  return password === confirmation ? null : 'The passwords do not match.';
}

export const PASSWORD_HINT = `At least ${PASSWORD_MIN_LENGTH} characters. A short sentence is easy to remember and hard to guess.`;

type Errors<K extends string> = Partial<Record<K, string>>;

/** Runs validators, returning only the failures. */
export function collectErrors<K extends string>(checks: Record<K, string | null>): Errors<K> {
  const errors: Errors<K> = {};
  for (const key of Object.keys(checks) as K[]) {
    const message = checks[key];
    if (message) errors[key] = message;
  }
  return errors;
}
