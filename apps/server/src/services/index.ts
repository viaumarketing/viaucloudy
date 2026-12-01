import type { FastifyBaseLogger } from 'fastify';
import type { AppConfig } from '../config';
import type { Db } from '../db/client';
import { TokenService } from '../lib/tokens';
import { AuditService } from './audit';
import { EntitlementService } from './entitlements';
import type { JobQueue } from './jobs';
import { Mailer } from './mailer';
import { SettingsService } from './settings';
import type { MarkersService } from '../modules/markers/service';
import type { BillingService, LibraryService, MetadataService, PlaybackService } from './types';

/**
 * Service container available as `app.services`. Core services are created in createCoreServices();
 * module services (metadata, library, playback, billing) are attached by their module plugin during registration
 * (see src/app.ts) — they are typed as definitely-present because app.ts registers every module.
 */
export interface Services {
  config: AppConfig;
  db: Db;
  tokens: TokenService;
  settings: SettingsService;
  entitlements: EntitlementService;
  jobs: JobQueue;
  mailer: Mailer;
  audit: AuditService;
  metadata: MetadataService;
  library: LibraryService;
  playback: PlaybackService;
  billing: BillingService;
  markers: MarkersService;
}

export type CoreServices = Omit<Services, 'metadata' | 'library' | 'playback' | 'billing' | 'markers'>;

export function createCoreServices(deps: {
  config: AppConfig;
  db: Db;
  jobs: JobQueue;
  log: FastifyBaseLogger;
}): CoreServices {
  const settings = new SettingsService(deps.db, deps.config);
  return {
    config: deps.config,
    db: deps.db,
    tokens: new TokenService(deps.config.jwtSecret),
    settings,
    entitlements: new EntitlementService(deps.db),
    jobs: deps.jobs,
    mailer: new Mailer(settings, deps.log),
    audit: new AuditService(deps.db),
  };
}

export type { JobQueue } from './jobs';
export type * from './types';
