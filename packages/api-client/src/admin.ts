import type {
  AdminActiveSession,
  AdminAuditPage,
  AdminCollection,
  AdminCollectionDetail,
  AdminCollectionKind,
  AdminDetectMarkersResponse,
  AdminCreateCollectionInput,
  AdminCreateUserInput,
  AdminEpisode,
  AdminJobQueue,
  AdminSettings,
  AdminStats,
  AdminTitleDetail,
  AdminTitlePage,
  AdminTitleSort,
  AdminTitleStatusFilter,
  AdminUpdateCollectionRequest,
  AdminUpdateEpisodeRequest,
  AdminUpdateSeasonRequest,
  AdminUpdateTitleRequest,
  AdminUpdateUserRequest,
  AdminUser,
  AdminUserDetail,
  AdminUserPage,
  OkResponse,
  TitleType,
  UserRole,
} from '@viaucloudy/contracts';
import type { HttpClient } from './http';

export interface AdminUserListOptions {
  /** Case-insensitive email / display-name substring. */
  q?: string;
  role?: UserRole;
  disabled?: boolean;
  cursor?: string | null;
  /** Default 50, max 100. */
  limit?: number;
}

export interface AdminTitleListOptions {
  /** Case-insensitive title / original-title substring. */
  q?: string;
  type?: TitleType;
  libraryId?: string;
  status?: AdminTitleStatusFilter;
  hidden?: boolean;
  /** Default `title` (A→Z). */
  sort?: AdminTitleSort;
  cursor?: string | null;
  limit?: number;
}

export interface AdminAuditListOptions {
  /** Exact action or dotted prefix (`admin.user` matches `admin.user.update`). */
  action?: string;
  actorId?: string;
  targetType?: string;
  targetId?: string;
  cursor?: string | null;
  limit?: number;
}

const enc = encodeURIComponent;
const flag = (v: boolean | undefined): string | undefined => (v === undefined ? undefined : v ? 'true' : 'false');

/**
 * Client for the `admin` domain (see docs/API.md, section "admin"). Role admin/owner. Plans and subscription
 * grants are on `api.billing`, libraries/media files on `api.library`, metadata matching on `api.metadata`.
 */
export class AdminApi {
  constructor(protected readonly http: HttpClient) {}

  // ---- dashboard -----------------------------------------------------------------------------------------

  stats(): Promise<AdminStats> {
    return this.http.request<AdminStats>('GET', '/admin/stats');
  }

  // ---- users ---------------------------------------------------------------------------------------------

  /** Accounts, newest first. Pass `nextCursor` back as `cursor` for the next page. */
  listUsers(opts: AdminUserListOptions = {}): Promise<AdminUserPage> {
    return this.http.request<AdminUserPage>('GET', '/admin/users', {
      query: { q: opts.q, role: opts.role, disabled: flag(opts.disabled), cursor: opts.cursor, limit: opts.limit },
    });
  }

  /** Profiles, devices, subscription history, recent activity and live streams of an account. */
  getUser(id: string): Promise<AdminUserDetail> {
    return this.http.request<AdminUserDetail>('GET', `/admin/users/${enc(id)}`);
  }

  /** Only the owner may create admins. `planId` grants a complimentary (manual) subscription. */
  createUser(input: AdminCreateUserInput): Promise<AdminUser> {
    return this.http.request<AdminUser>('POST', '/admin/users', { body: input });
  }

  /** Role changes involving admin are owner-only; `disabled: true` signs the user out everywhere. */
  updateUser(id: string, input: AdminUpdateUserRequest): Promise<AdminUser> {
    return this.http.request<AdminUser>('PATCH', `/admin/users/${enc(id)}`, { body: input });
  }

  /** Ends the account's subscriptions (Stripe included) and deletes it. The owner cannot be deleted. */
  deleteUser(id: string): Promise<OkResponse> {
    return this.http.request<OkResponse>('DELETE', `/admin/users/${enc(id)}`);
  }

  // ---- titles & episodes ---------------------------------------------------------------------------------

  listTitles(opts: AdminTitleListOptions = {}): Promise<AdminTitlePage> {
    return this.http.request<AdminTitlePage>('GET', '/admin/titles', {
      query: {
        q: opts.q,
        type: opts.type,
        libraryId: opts.libraryId,
        status: opts.status,
        hidden: flag(opts.hidden),
        sort: opts.sort,
        cursor: opts.cursor,
        limit: opts.limit,
      },
    });
  }

  getTitle(id: string): Promise<AdminTitleDetail> {
    return this.http.request<AdminTitleDetail>('GET', `/admin/titles/${enc(id)}`);
  }

  /** Metadata edits lock the title against automatic refreshes unless `isLocked: false` is sent. */
  updateTitle(id: string, input: AdminUpdateTitleRequest): Promise<AdminTitleDetail> {
    return this.http.request<AdminTitleDetail>('PATCH', `/admin/titles/${enc(id)}`, { body: input });
  }

  /** Release date of a season ("Coming soon" before it; null = available with the show). */
  updateSeason(id: string, input: AdminUpdateSeasonRequest): Promise<AdminTitleDetail> {
    return this.http.request<AdminTitleDetail>('PATCH', `/admin/seasons/${enc(id)}`, { body: input });
  }

  /** Name / overview / skip-intro and credits markers (milliseconds, null clears). */
  updateEpisode(id: string, input: AdminUpdateEpisodeRequest): Promise<AdminEpisode> {
    return this.http.request<AdminEpisode>('PATCH', `/admin/episodes/${enc(id)}`, { body: input });
  }

  /** Detect skip-intro / credits markers again for a show (markers typed in by an admin are kept). */
  detectMarkers(titleId: string): Promise<AdminDetectMarkersResponse> {
    return this.http.request<AdminDetectMarkersResponse>('POST', `/admin/titles/${enc(titleId)}/markers/detect`);
  }

  // ---- collections ---------------------------------------------------------------------------------------

  listCollections(opts: { kind?: AdminCollectionKind } = {}): Promise<AdminCollection[]> {
    return this.http.request<AdminCollection[]>('GET', '/admin/collections', { query: { kind: opts.kind } });
  }

  getCollection(id: string): Promise<AdminCollectionDetail> {
    return this.http.request<AdminCollectionDetail>('GET', `/admin/collections/${enc(id)}`);
  }

  createCollection(input: AdminCreateCollectionInput): Promise<AdminCollectionDetail> {
    return this.http.request<AdminCollectionDetail>('POST', '/admin/collections', { body: input });
  }

  /** `titleIds` replaces the items (in order). */
  updateCollection(id: string, input: AdminUpdateCollectionRequest): Promise<AdminCollectionDetail> {
    return this.http.request<AdminCollectionDetail>('PATCH', `/admin/collections/${enc(id)}`, { body: input });
  }

  deleteCollection(id: string): Promise<OkResponse> {
    return this.http.request<OkResponse>('DELETE', `/admin/collections/${enc(id)}`);
  }

  // ---- settings ------------------------------------------------------------------------------------------

  /** Effective settings; secrets are `SETTINGS_SECRET_MASK` when set, '' when unset. */
  getSettings(): Promise<AdminSettings> {
    return this.http.request<AdminSettings>('GET', '/admin/settings');
  }

  /**
   * Partial update. Secrets: the mask leaves them unchanged, '' clears them, changing them needs the owner.
   * Env-overridden keys answer 409.
   */
  updateSettings(values: Record<string, unknown>): Promise<AdminSettings> {
    return this.http.request<AdminSettings>('PATCH', '/admin/settings', { body: values });
  }

  // ---- streams, audit, jobs ------------------------------------------------------------------------------

  /** Active playback sessions ("Now playing"). */
  listSessions(): Promise<AdminActiveSession[]> {
    return this.http.request<AdminActiveSession[]>('GET', '/admin/sessions');
  }

  /** Stops a stream; the player is told to halt on its next heartbeat. */
  stopSession(id: string): Promise<OkResponse> {
    return this.http.request<OkResponse>('DELETE', `/admin/sessions/${enc(id)}`);
  }

  audit(opts: AdminAuditListOptions = {}): Promise<AdminAuditPage> {
    return this.http.request<AdminAuditPage>('GET', '/admin/audit', {
      query: {
        action: opts.action,
        actorId: opts.actorId,
        targetType: opts.targetType,
        targetId: opts.targetId,
        cursor: opts.cursor,
        limit: opts.limit,
      },
    });
  }

  /** pg-boss queue overview (empty when the server runs jobs in-process). */
  jobs(): Promise<AdminJobQueue[]> {
    return this.http.request<AdminJobQueue[]>('GET', '/admin/jobs');
  }
}
