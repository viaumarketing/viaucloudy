import { ApiError } from '@viaucloudy/api-client';
import type {
  CreateLibraryRequest,
  Library,
  LibraryType,
  MetadataProvider,
  UpdateLibraryRequest,
} from '@viaucloudy/contracts';

/** Editable fields of the Add library / Edit library form (strings as typed). */
export interface LibraryFormValues {
  name: string;
  type: LibraryType;
  paths: string[];
  metadataProvider: MetadataProvider;
  language: string;
  country: string;
  watchForChanges: boolean;
  scanIntervalMinutes: number;
  isEnabled: boolean;
}

export type LibraryFormErrors = Partial<Record<'name' | 'paths' | 'language' | 'country' | 'scanIntervalMinutes', string>>;

/** Movies are always looked up on TMDB; shows default to TheTVDB (falls back to TMDB without a TVDB key). */
export const defaultProvider = (type: LibraryType): MetadataProvider => (type === 'movies' ? 'tmdb' : 'tvdb');

export function emptyLibraryForm(defaults: { language?: string; country?: string } = {}): LibraryFormValues {
  return {
    name: '',
    type: 'movies',
    paths: [],
    metadataProvider: 'tmdb',
    language: defaults.language ?? 'en',
    country: defaults.country ?? 'US',
    watchForChanges: true,
    scanIntervalMinutes: 360,
    isEnabled: true,
  };
}

export function libraryToForm(library: Library): LibraryFormValues {
  return {
    name: library.name,
    type: library.type,
    paths: [...library.paths],
    metadataProvider: library.metadataProvider,
    language: library.language,
    country: library.country,
    watchForChanges: library.watchForChanges,
    scanIntervalMinutes: library.scanIntervalMinutes,
    isEnabled: library.isEnabled,
  };
}

const LANGUAGE = /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})?$/;
const COUNTRY = /^[A-Za-z]{2}$/;

/** Client-side checks mirroring the API contract (CreateLibraryRequest); the server checks the folders. */
export function validateLibraryForm(values: LibraryFormValues): LibraryFormErrors {
  const errors: LibraryFormErrors = {};
  const name = values.name.trim();
  if (!name) errors.name = 'Give the library a name, for example “Movies”.';
  else if (name.length > 80) errors.name = 'Use at most 80 characters.';
  if (values.paths.length === 0) errors.paths = 'Choose at least one folder.';
  else if (values.paths.length > 20) errors.paths = 'A library can have at most 20 folders.';
  if (!LANGUAGE.test(values.language.trim())) errors.language = 'Use a language code such as “en” or “pt-BR”.';
  if (!COUNTRY.test(values.country.trim())) errors.country = 'Use a two-letter country code such as “US”.';
  const interval = values.scanIntervalMinutes;
  if (!Number.isInteger(interval) || (interval !== 0 && (interval < 15 || interval > 10_080))) {
    errors.scanIntervalMinutes = 'Choose “Never” or 15 minutes to 7 days.';
  }
  return errors;
}

export function toCreateLibraryRequest(values: LibraryFormValues): CreateLibraryRequest {
  return {
    name: values.name.trim(),
    type: values.type,
    paths: values.paths,
    metadataProvider: values.type === 'movies' ? 'tmdb' : values.metadataProvider,
    language: values.language.trim(),
    country: values.country.trim().toUpperCase(),
    watchForChanges: values.watchForChanges,
    scanIntervalMinutes: values.scanIntervalMinutes,
    isEnabled: values.isEnabled,
  };
}

/** Only the fields that changed (the type of a library never changes). Empty object = nothing to save. */
export function toUpdateLibraryRequest(library: Library, values: LibraryFormValues): UpdateLibraryRequest {
  const next = toCreateLibraryRequest(values);
  const patch: UpdateLibraryRequest = {};
  if (next.name !== library.name) patch.name = next.name;
  if (next.paths.join('\n') !== library.paths.join('\n')) patch.paths = next.paths;
  if (next.metadataProvider !== library.metadataProvider) patch.metadataProvider = next.metadataProvider;
  if (next.language !== library.language) patch.language = next.language;
  if (next.country !== library.country) patch.country = next.country;
  if (next.watchForChanges !== library.watchForChanges) patch.watchForChanges = next.watchForChanges;
  if (next.scanIntervalMinutes !== library.scanIntervalMinutes) patch.scanIntervalMinutes = next.scanIntervalMinutes;
  if (next.isEnabled !== library.isEnabled) patch.isEnabled = next.isEnabled;
  return patch;
}

const PATH_REASONS: Record<string, string> = {
  not_absolute: 'is not a full path.',
  traversal: 'may not contain “..”.',
  outside_roots: 'is outside the media folders the server may read (MEDIA_ROOTS).',
  not_found: 'does not exist (any more).',
  not_directory: 'is a file, not a folder.',
  nested: 'is inside another folder of this library.',
};

/** Server answer → form error (folder problems name the folder). Null when it is not a form problem. */
export function libraryServerError(error: unknown): LibraryFormErrors | null {
  if (!(error instanceof ApiError)) return null;
  if (error.code === 'conflict') {
    return { paths: 'One of these folders already belongs to another library (or contains one). Choose another folder.' };
  }
  if (error.code === 'validation_failed') {
    const details = (error.details ?? {}) as { path?: unknown; reason?: unknown };
    const reason = typeof details.reason === 'string' ? PATH_REASONS[details.reason] : undefined;
    if (reason) return { paths: `${typeof details.path === 'string' ? details.path : 'A folder'} ${reason}` };
  }
  return null;
}
