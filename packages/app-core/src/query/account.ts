import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  AvatarList,
  ChangePasswordRequest,
  CreateProfileRequest,
  Device,
  DeviceCodeApproveRequest,
  DeviceCodeInfo,
  ForgotPasswordRequest,
  Profile,
  ResetPasswordRequest,
  SetProfilePinRequest,
  UpdateAccountRequest,
  UpdateProfileRequest,
} from '@viaucloudy/contracts';
import { useApi, useSessionStore } from '../client/context';
import { queryKeys } from './keys';
import { isEnabled, useAccountScope, type QueryOptions } from './options';

// ---- account & password -------------------------------------------------------------------------------------

/** POST /auth/password/forgot — always succeeds (no account enumeration). */
export function useForgotPassword() {
  const api = useApi();
  return useMutation({ mutationFn: (input: ForgotPasswordRequest) => api.auth.forgotPassword(input) });
}

/** POST /auth/password/reset — with the emailed token; signs out every device. */
export function useResetPassword() {
  const api = useApi();
  return useMutation({ mutationFn: (input: ResetPasswordRequest) => api.auth.resetPassword(input) });
}

/** POST /auth/password/change — other devices are signed out, so the device list is refreshed. */
export function useChangePassword() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: ChangePasswordRequest) => api.auth.changePassword(input),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.account.devices() }),
  });
}

/** PATCH /auth/account — the returned user replaces `me.user` without another round trip. */
export function useUpdateAccount() {
  const api = useApi();
  const session = useSessionStore();
  return useMutation({
    mutationFn: (input: UpdateAccountRequest) => api.auth.updateAccount(input),
    onSuccess: (user) => session.patchMe((me) => ({ ...me, user })),
  });
}

// ---- TV sign-in approval (activation page) ------------------------------------------------------------------

/** GET /auth/device-code/{userCode} — what asks to sign in (404 for unknown/expired codes). */
export function useDeviceCodeInfo(
  userCode: string | null | undefined,
  options?: QueryOptions<DeviceCodeInfo>,
) {
  const api = useApi();
  const scope = useAccountScope();
  const code = userCode?.trim() ?? '';
  return useQuery({
    retry: false,
    ...options,
    queryKey: queryKeys.account.deviceCode(code),
    queryFn: () => api.auth.getDeviceCode(code),
    enabled: isEnabled(scope, options, code.length > 0),
  });
}

/** POST /auth/device-code/approve — approving adds a device. */
export function useApproveDeviceCode() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: DeviceCodeApproveRequest) => api.auth.approveDeviceCode(input),
    onSuccess: (_data, input) => {
      queryClient.removeQueries({ queryKey: queryKeys.account.deviceCode(input.userCode) });
      return queryClient.invalidateQueries({ queryKey: queryKeys.account.devices() });
    },
  });
}

// ---- profiles -----------------------------------------------------------------------------------------------

/** GET /profiles — "Who's watching?" (account-level: works before a profile is selected). */
export function useProfiles(options?: QueryOptions<Profile[]>) {
  const api = useApi();
  const scope = useAccountScope();
  return useQuery({
    ...options,
    queryKey: queryKeys.account.profiles(),
    queryFn: () => api.profiles.list(),
    enabled: isEnabled(scope, options),
  });
}

/** GET /profiles/avatars — the built-in avatar set (public, static). */
export function useAvatars(options?: QueryOptions<AvatarList>) {
  const api = useApi();
  return useQuery({
    staleTime: Infinity,
    ...options,
    queryKey: queryKeys.public.avatars(),
    queryFn: () => api.profiles.avatars(),
    enabled: options?.enabled ?? true,
  });
}

function useProfileListUpdater() {
  const queryClient = useQueryClient();
  return (update: (profiles: Profile[]) => Profile[]) =>
    queryClient.setQueryData<Profile[]>(queryKeys.account.profiles(), (list) => (list ? update(list) : list));
}

/** POST /profiles — 403 `profile_limit_reached` at the plan's limit. */
export function useCreateProfile() {
  const api = useApi();
  const queryClient = useQueryClient();
  const updateList = useProfileListUpdater();
  return useMutation({
    mutationFn: (input: CreateProfileRequest) => api.profiles.create(input),
    onSuccess: (profile) => {
      updateList((list) => [...list, profile]);
      return queryClient.invalidateQueries({ queryKey: queryKeys.account.profiles() });
    },
  });
}

export interface UpdateProfileVariables {
  id: string;
  input: UpdateProfileRequest;
}

/**
 * PATCH /profiles/{id}. Editing the active profile reloads `me`; changing maturity or kids mode changes what
 * the profile may see, so its catalog caches are invalidated.
 */
export function useUpdateProfile() {
  const api = useApi();
  const session = useSessionStore();
  const queryClient = useQueryClient();
  const updateList = useProfileListUpdater();
  return useMutation({
    mutationFn: ({ id, input }: UpdateProfileVariables) => api.profiles.update(id, input),
    onSuccess: async (profile, { input }) => {
      updateList((list) => list.map((p) => (p.id === profile.id ? profile : p)));
      const tasks: Array<Promise<unknown>> = [];
      if (input.maturityLevel !== undefined || input.isKids !== undefined) {
        tasks.push(queryClient.invalidateQueries({ queryKey: queryKeys.profile.scope(profile.id) }));
      }
      if (currentProfileId(session) === profile.id) tasks.push(session.refreshMe());
      await Promise.all(tasks);
    },
  });
}

export interface SetProfilePinVariables extends SetProfilePinRequest {
  id: string;
}

/** PUT /profiles/{id}/pin — set (`pin: "1234"`) or remove (`pin: null`); needs the account password. */
export function useSetProfilePin() {
  const api = useApi();
  const session = useSessionStore();
  const updateList = useProfileListUpdater();
  return useMutation({
    mutationFn: ({ id, ...input }: SetProfilePinVariables) => api.profiles.setPin(id, input),
    onSuccess: async (_data, { id, pin }) => {
      updateList((list) => list.map((p) => (p.id === id ? { ...p, hasPin: pin !== null } : p)));
      if (currentProfileId(session) === id) await session.refreshMe();
    },
  });
}

/**
 * DELETE /profiles/{id} — drops the profile's catalog caches. Deleting the selected profile also replaces the
 * access token: the server trusts no token naming a profile that no longer exists (account and admin routes answer
 * 403 `restricted_profile` to it), and a refreshed one carries the session's current state (no profile).
 */
export function useDeleteProfile() {
  const api = useApi();
  const session = useSessionStore();
  const queryClient = useQueryClient();
  const updateList = useProfileListUpdater();
  return useMutation({
    mutationFn: (id: string) => api.profiles.remove(id),
    onSuccess: async (_data, id) => {
      updateList((list) => list.filter((p) => p.id !== id));
      queryClient.removeQueries({ queryKey: queryKeys.profile.scope(id) });
      if (currentProfileId(session) === id) {
        await api.http.refresh();
        await session.refreshMe();
      }
      await queryClient.invalidateQueries({ queryKey: queryKeys.account.profiles() });
    },
  });
}

function currentProfileId(session: ReturnType<typeof useSessionStore>): string | null {
  const state = session.getSnapshot();
  return state.status === 'signedIn' ? (state.me.profile?.id ?? null) : null;
}

// ---- devices ------------------------------------------------------------------------------------------------

/** GET /devices — signed-in devices, the current one first. */
export function useDevices(options?: QueryOptions<Device[]>) {
  const api = useApi();
  const scope = useAccountScope();
  return useQuery({
    ...options,
    queryKey: queryKeys.account.devices(),
    queryFn: () => api.devices.list(),
    enabled: isEnabled(scope, options),
  });
}

/** DELETE /devices/{id} — signs that device out. */
export function useRevokeDevice() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.devices.revoke(id),
    onSuccess: (_data, id) => {
      queryClient.setQueryData<Device[]>(queryKeys.account.devices(), (list) =>
        list?.filter((d) => d.id !== id),
      );
      return queryClient.invalidateQueries({ queryKey: queryKeys.account.devices() });
    },
  });
}

/** POST /devices/sign-out-all — every device except this one. */
export function useSignOutAllDevices() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => api.devices.signOutAll(),
    onSuccess: () => {
      queryClient.setQueryData<Device[]>(queryKeys.account.devices(), (list) =>
        list?.filter((d) => d.current),
      );
      return queryClient.invalidateQueries({ queryKey: queryKeys.account.devices() });
    },
  });
}
