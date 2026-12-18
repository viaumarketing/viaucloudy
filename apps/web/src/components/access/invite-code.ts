/** Invite codes as the server makes them (contracts `InviteCode`). */
const INVITE_CODE = /^[A-Za-z0-9_-]{8,64}$/;

export const isInviteCode = (value: string | null | undefined): value is string =>
  typeof value === 'string' && INVITE_CODE.test(value);

/**
 * The code in what someone pasted: the whole invite link (`https://server/invite/<code>`, with or without the
 * scheme), its path, or the bare code. Null when there is no usable code.
 */
export function inviteCodeFrom(value: string): string | null {
  const text = value.trim();
  if (!text) return null;
  if (isInviteCode(text)) return text;
  const match = /(?:^|\/)invite\/([^/?#\s]+)/.exec(text);
  if (!match?.[1]) return null;
  let code: string;
  try {
    code = decodeURIComponent(match[1]);
  } catch {
    return null;
  }
  return isInviteCode(code) ? code : null;
}
