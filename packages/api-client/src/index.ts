import { AdminApi } from './admin';
import { AuthApi } from './auth';
import { BillingApi } from './billing';
import { CatalogApi } from './catalog';
import { DevicesApi } from './devices';
import { HttpClient, type ApiClientOptions } from './http';
import { imageUrl } from './images';
import { LibraryApi } from './library';
import { MetadataApi } from './metadata';
import { PlaybackApi } from './playback';
import { ProfilesApi } from './profiles';
import { SystemApi } from './system';

export * from './http';
export * from './images';
export * from './tokenClaims';
export type { PlaybackRequestOptions } from './playback';

/**
 * The one client every app uses:
 *
 *   const api = createApiClient({ baseUrl: 'https://watch.example.com', identity: { platform: 'ios', deviceName: 'iPhone' }, tokenStore });
 *   await api.auth.login({ email, password });
 *   const home = await api.catalog.home();
 *   <img src={api.image(card.images.poster, 342)} />
 */
export class ApiClient {
  readonly http: HttpClient;
  readonly system: SystemApi;
  readonly auth: AuthApi;
  readonly profiles: ProfilesApi;
  readonly devices: DevicesApi;
  readonly billing: BillingApi;
  readonly catalog: CatalogApi;
  readonly playback: PlaybackApi;
  readonly library: LibraryApi;
  readonly metadata: MetadataApi;
  readonly admin: AdminApi;

  constructor(options: ApiClientOptions) {
    this.http = new HttpClient(options);
    this.system = new SystemApi(this.http);
    this.auth = new AuthApi(this.http);
    this.profiles = new ProfilesApi(this.http);
    this.devices = new DevicesApi(this.http);
    this.billing = new BillingApi(this.http);
    this.catalog = new CatalogApi(this.http);
    this.playback = new PlaybackApi(this.http);
    this.library = new LibraryApi(this.http);
    this.metadata = new MetadataApi(this.http);
    this.admin = new AdminApi(this.http);
  }

  /** Artwork URL for an image key. */
  image(key: string | null | undefined, width: number, format: 'webp' | 'jpeg' = 'webp'): string | null {
    return imageUrl(this.http.baseUrl, key, width, format);
  }

  /** Absolute URL for a server-provided relative URL (stream URLs, subtitle URLs ...). */
  absolute(pathOrUrl: string): string {
    return /^https?:\/\//.test(pathOrUrl) ? pathOrUrl : `${this.http.baseUrl}${pathOrUrl}`;
  }
}

export const createApiClient = (options: ApiClientOptions) => new ApiClient(options);

export { AdminApi, AuthApi, BillingApi, CatalogApi, DevicesApi, LibraryApi, MetadataApi, PlaybackApi, ProfilesApi, SystemApi };
