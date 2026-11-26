import type {
  AvatarList,
  CreateProfileRequest,
  OkResponse,
  Profile,
  SetProfilePinRequest,
  UpdateProfileRequest,
} from '@viaucloudy/contracts';
import { API_PREFIX, type HttpClient } from './http';

/** Client for the `profiles` domain (see docs/API.md). Owned by the server `profiles` module. */
export class ProfilesApi {
  constructor(protected readonly http: HttpClient) {}

  /** GET /profiles */
  list(): Promise<Profile[]> {
    return this.http.request<Profile[]>('GET', '/profiles');
  }

  /**
   * POST /profiles — 403 `profile_limit_reached` when the plan's profile limit is hit; 403 `forbidden` while a kids
   * profile is selected (kids sessions cannot add profiles).
   */
  create(input: CreateProfileRequest): Promise<Profile> {
    return this.http.request<Profile>('POST', '/profiles', { body: input });
  }

  /** PATCH /profiles/{id} — a kids session may only edit itself and never loosen its restrictions (403 `forbidden`). */
  update(id: string, input: UpdateProfileRequest): Promise<Profile> {
    return this.http.request<Profile>('PATCH', `/profiles/${encodeURIComponent(id)}`, { body: input });
  }

  /** PUT /profiles/{id}/pin — set (`pin: "1234"`) or remove (`pin: null`) a lock; needs the account password. */
  setPin(id: string, input: SetProfilePinRequest): Promise<OkResponse> {
    return this.http.request<OkResponse>('PUT', `/profiles/${encodeURIComponent(id)}/pin`, { body: input });
  }

  /** DELETE /profiles/{id} — the last profile of an account cannot be deleted (409); 403 from a kids session. */
  remove(id: string): Promise<OkResponse> {
    return this.http.request<OkResponse>('DELETE', `/profiles/${encodeURIComponent(id)}`);
  }

  /** GET /profiles/avatars — the built-in avatar set. */
  avatars(): Promise<AvatarList> {
    return this.http.request<AvatarList>('GET', '/profiles/avatars', { auth: false });
  }

  /** Absolute URL of an avatar image, from its key (`avatar-07`) or a server-provided `avatarUrl` path. */
  avatarUrl(keyOrPath: string): string {
    if (/^https?:\/\//.test(keyOrPath)) return keyOrPath;
    if (keyOrPath.startsWith('/')) return `${this.http.baseUrl}${keyOrPath}`;
    return `${this.http.baseUrl}${API_PREFIX}/profiles/avatars/${encodeURIComponent(keyOrPath)}.svg`;
  }
}
