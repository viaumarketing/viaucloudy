import { and, eq, inArray, isNotNull } from 'drizzle-orm';
import type { AdminUser, Profile } from '@vyntrix/contracts';
import type { App } from '../../src/app';
import type { Db } from '../../src/db/client';
import { devices, subscriptions, users } from '../../src/db/schema';
import { DEMO_SEED_DEVICE_NAME, demoClient, isApiError, type ApiClient } from './api';
import { DEMO_LEVELS, type DemoAccount, type DemoProfile } from './catalog/accounts';

/**
 * Demo accounts, created through the public API like a real admin would: the owner registers (first account on
 * the server), everyone else is created with `POST /admin/users` (+ a manual plan grant), profiles and PINs are
 * set up by signing in as the account. Existing accounts are reused as they are.
 */

export interface SeededProfile {
  spec: DemoProfile;
  profile: Profile;
}

export interface SeededAccount {
  spec: DemoAccount;
  userId: string;
  created: boolean;
  /** Signed in as this account (null when the demo password no longer works). */
  api: ApiClient | null;
  profiles: SeededProfile[];
}

export class DemoSeedError extends Error {
  override name = 'DemoSeedError';
}

/** Sign in as the owner, registering it when the server has no accounts yet. */
export async function ensureOwner(app: App, spec: DemoAccount, password: string): Promise<{ api: ApiClient; userId: string; created: boolean }> {
  const api = demoClient(app);
  const info = await api.system.info();
  if (info.setupRequired) {
    const tokens = await api.auth.register({ email: spec.email, password, displayName: spec.displayName });
    if (tokens.user.role !== 'owner') throw new DemoSeedError(`${spec.email} was registered but did not become the owner`);
    return { api, userId: tokens.user.id, created: true };
  }
  try {
    const tokens = await api.auth.login({ email: spec.email, password });
    if (tokens.user.role !== 'owner' && tokens.user.role !== 'admin') {
      throw new DemoSeedError(`${spec.email} exists but is not an admin of this server; run the seed with --reset`);
    }
    return { api, userId: tokens.user.id, created: false };
  } catch (err) {
    if (isApiError(err, 'invalid_credentials')) {
      const [demoOwner] = await app.db.select({ id: users.id }).from(users).where(eq(users.email, spec.email)).limit(1);
      throw new DemoSeedError(
        demoOwner
          ? `${spec.email} exists but no longer signs in with the demo password. Run the seed with --reset to start over.`
          : `This database already has accounts and no ${spec.email}: it is not a demo database. Use another database, ` +
            'or run the seed with --reset --force to wipe it.',
      );
    }
    throw err;
  }
}

async function findUser(admin: ApiClient, email: string): Promise<AdminUser | null> {
  const page = await admin.admin.listUsers({ q: email });
  return page.items.find((u) => u.email === email) ?? null;
}

type PlanRef = { id: string; slug: string };

/** Note on the grant that a "lapsed" account gets and immediately loses (identifies the seed's own grant). */
export const LAPSED_GRANT_NOTE = 'Demo: access that has since ended';

/**
 * A lapsed account is created in three requests (create, grant, revoke). When a run was interrupted between the
 * last two, the account keeps the seed's grant and would be entitled: end it. Grants made by anyone else are
 * left alone.
 */
async function finishLapse(app: App, admin: ApiClient, user: AdminUser): Promise<boolean> {
  if (!user.subscription || user.subscription.provider !== 'manual') return false;
  const [grant] = await app.db
    .select({ id: subscriptions.id })
    .from(subscriptions)
    .where(and(eq(subscriptions.id, user.subscription.id), eq(subscriptions.note, LAPSED_GRANT_NOTE)));
  if (!grant) return false;
  await admin.access.adminRevokeSubscription(user.id);
  return true;
}

async function createAccount(admin: ApiClient, spec: DemoAccount, password: string, plans: Map<string, PlanRef>): Promise<string> {
  const plan = spec.plan ? plans.get(spec.plan) : undefined;
  if (spec.plan && !plan) throw new DemoSeedError(`Access level "${spec.plan}" does not exist`);
  const user = await admin.admin.createUser({ email: spec.email, password, displayName: spec.displayName, role: 'user', planId: plan?.id });
  if (spec.lapsedPlan) {
    const lapsed = plans.get(spec.lapsedPlan);
    if (!lapsed) throw new DemoSeedError(`Access level "${spec.lapsedPlan}" does not exist`);
    // A grant that is then revoked leaves ended access in the account's history.
    await admin.access.adminGrantSubscription(user.id, { planId: lapsed.id, note: LAPSED_GRANT_NOTE });
    await admin.access.adminRevokeSubscription(user.id);
  }
  return user.id;
}

/** Default profile (renamed when the account is new) + the other profiles of the spec, PINs included. */
async function ensureProfiles(api: ApiClient, spec: DemoAccount, password: string, isNew: boolean): Promise<SeededProfile[]> {
  let list = await api.profiles.list();
  const [first, ...rest] = spec.profiles;
  const out: SeededProfile[] = [];
  if (first) {
    let profile = list.find((p) => p.name === first.name) ?? (isNew ? list[0] : undefined);
    if (profile && isNew && (profile.name !== first.name || profile.avatar !== first.avatar)) {
      profile = await api.profiles.update(profile.id, { name: first.name, avatar: first.avatar });
    }
    if (profile) out.push({ spec: first, profile });
  }
  for (const p of rest) {
    let profile = list.find((x) => x.name === p.name);
    if (!profile) {
      profile = await api.profiles.create({ name: p.name, avatar: p.avatar, isKids: p.isKids, maturityLevel: p.maturityLevel });
      list = [...list, profile];
    }
    out.push({ spec: p, profile });
  }
  for (const entry of out) {
    const { spec: p, profile } = entry;
    if (p.pin && !profile.hasPin) {
      await api.profiles.setPin(profile.id, { pin: p.pin, password });
      entry.profile = { ...profile, hasPin: true };
    }
    if (isNew && p.subtitleLanguage && profile.subtitleLanguage !== p.subtitleLanguage) {
      entry.profile = await api.profiles.update(profile.id, { subtitleLanguage: p.subtitleLanguage });
    }
  }
  return out;
}

export async function ensureAccounts(
  app: App,
  owner: { api: ApiClient; userId: string; created: boolean },
  specs: DemoAccount[],
  password: string,
  log: (msg: string) => void = () => undefined,
  /** Called for every session the seed opens, as soon as it is open (so a failed run can still sign it out). */
  onSignedIn: (session: { api: ApiClient; userId: string }) => void = () => undefined,
): Promise<SeededAccount[]> {
  // Admin listing: includes levels an admin has since deactivated (still grantable).
  let levels = await owner.api.access.adminListPlans();
  const missing = DEMO_LEVELS.filter((level) => !levels.some((l) => l.slug === level.slug));
  for (const level of missing) await owner.api.access.adminCreatePlan(level);
  if (missing.length) {
    levels = await owner.api.access.adminListPlans();
    log(`  added the demo access levels: ${missing.map((l) => l.slug).join(', ')}`);
  }
  const plans = new Map<string, PlanRef>(levels.map((p) => [p.slug, p]));
  const out: SeededAccount[] = [];
  for (const spec of specs) {
    let userId: string;
    let created = false;
    let api: ApiClient | null;
    if (spec.role === 'owner') {
      userId = owner.userId;
      created = owner.created;
      api = owner.api;
    } else {
      const existing = await findUser(owner.api, spec.email);
      created = existing === null;
      userId = existing?.id ?? (await createAccount(owner.api, spec, password, plans));
      if (existing && spec.lapsedPlan && !spec.plan && (await finishLapse(app, owner.api, existing))) {
        log(`  ${spec.email}: ended the demo grant an interrupted run left active`);
      }
      api = demoClient(app);
      try {
        await api.auth.login({ email: spec.email, password });
        onSignedIn({ api, userId });
      } catch (err) {
        if (!isApiError(err)) throw err;
        log(`  ! ${spec.email}: cannot sign in with the demo password (${err.code}); profiles and activity skipped`);
        api = null;
      }
    }
    const profiles = api ? await ensureProfiles(api, spec, password, created) : [];
    out.push({ spec, userId, created, api, profiles });
  }
  return out;
}

/** Revoke the sessions the seed opened (they would otherwise show up under the accounts' devices). */
export async function signOutAll(accounts: Array<{ api: ApiClient | null }>): Promise<void> {
  for (const a of accounts) {
    await a.api?.auth.logout().catch(() => undefined);
  }
}

/**
 * Delete the signed-out device records (and their sessions) the seed's own sign-ins left on these accounts, so
 * re-running the seed does not pile up revoked "Vyntrix demo seed" devices. Returns how many were removed.
 */
export async function forgetSeedDevices(db: Db, userIds: string[]): Promise<number> {
  if (userIds.length === 0) return 0;
  const removed = await db
    .delete(devices)
    .where(and(inArray(devices.userId, userIds), eq(devices.name, DEMO_SEED_DEVICE_NAME), isNotNull(devices.revokedAt)))
    .returning({ id: devices.id });
  return removed.length;
}
