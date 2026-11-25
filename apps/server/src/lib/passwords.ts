import argon2 from 'argon2';

/** argon2id with OWASP-recommended parameters (19 MiB, t=2). */
const OPTIONS = { type: argon2.argon2id, memoryCost: 19456, timeCost: 2, parallelism: 1 } as const;

export const hashPassword = (password: string): Promise<string> => argon2.hash(password, OPTIONS);

export async function verifyPassword(hash: string, password: string): Promise<boolean> {
  try {
    return await argon2.verify(hash, password);
  } catch {
    return false;
  }
}

/** Password policy shared by register / reset / change. */
export const PASSWORD_MIN_LENGTH = 8;
