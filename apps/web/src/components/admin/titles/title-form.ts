import { MATURITY_LEVELS, maturityFromRating, type AdminTitleDetail, type AdminUpdateTitleRequest, type MaturityLevel } from '@viaucloudy/contracts';

/** The metadata edit form of a title (strings as typed). */
export interface TitleFormValues {
  title: string;
  originalTitle: string;
  year: string;
  tagline: string;
  overview: string;
  contentRating: string;
  /** `auto` = derived from the content rating by the server. */
  maturityLevel: 'auto' | `${MaturityLevel}`;
  genres: string;
}

export type TitleFormErrors = Partial<Record<keyof TitleFormValues, string>>;

export function titleToForm(title: AdminTitleDetail): TitleFormValues {
  const derived = title.contentRating ? maturityFromRating(title.contentRating) : null;
  return {
    title: title.title,
    originalTitle: title.originalTitle ?? '',
    year: title.year ? String(title.year) : '',
    tagline: title.tagline ?? '',
    overview: title.overview ?? '',
    contentRating: title.contentRating ?? '',
    // Shown as "automatic" while the level is what the rating gives anyway.
    maturityLevel: derived === title.maturityLevel ? 'auto' : (String(title.maturityLevel) as TitleFormValues['maturityLevel']),
    genres: title.genres.join(', '),
  };
}

export const parseGenres = (value: string): string[] => {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of value.split(',')) {
    const name = raw.trim().replace(/\s+/g, ' ');
    if (name && !seen.has(name.toLowerCase())) {
      seen.add(name.toLowerCase());
      out.push(name);
    }
  }
  return out;
};

export function validateTitleForm(values: TitleFormValues): TitleFormErrors {
  const errors: TitleFormErrors = {};
  if (!values.title.trim()) errors.title = 'Enter the title.';
  else if (values.title.trim().length > 300) errors.title = 'Use at most 300 characters.';
  if (values.originalTitle.trim().length > 300) errors.originalTitle = 'Use at most 300 characters.';
  if (values.year.trim()) {
    const year = Number(values.year);
    if (!/^\d{4}$/.test(values.year.trim()) || year < 1870 || year > 2200) errors.year = 'Use a year such as 2021.';
  }
  if (values.tagline.trim().length > 500) errors.tagline = 'Use at most 500 characters.';
  if (values.overview.trim().length > 10_000) errors.overview = 'Use at most 10,000 characters.';
  if (values.contentRating.trim().length > 20) errors.contentRating = 'Use a rating such as PG-13 or TV-MA.';
  const genres = parseGenres(values.genres);
  if (genres.length > 30) errors.genres = 'Use at most 30 genres.';
  else if (genres.some((g) => g.length > 60)) errors.genres = 'Each genre can have at most 60 characters.';
  return errors;
}

const orNull = (value: string) => (value.trim() ? value.trim() : null);

/** Changed fields only. `keepLocked: false` sends `isLocked: false` so automatic refreshes may overwrite again. */
export function titleFormToPatch(
  title: AdminTitleDetail,
  values: TitleFormValues,
  { keepLocked }: { keepLocked: boolean },
): AdminUpdateTitleRequest {
  const patch: AdminUpdateTitleRequest = {};
  const initial = titleToForm(title);
  if (values.title.trim() !== title.title) patch.title = values.title.trim();
  if (orNull(values.originalTitle) !== title.originalTitle) patch.originalTitle = orNull(values.originalTitle);
  const year = values.year.trim() ? Number(values.year) : null;
  if (year !== title.year) patch.year = year;
  if (orNull(values.tagline) !== title.tagline) patch.tagline = orNull(values.tagline);
  if (orNull(values.overview) !== title.overview) patch.overview = orNull(values.overview);
  const rating = orNull(values.contentRating);
  if (rating !== title.contentRating) patch.contentRating = rating;
  const explicitLevel = values.maturityLevel === 'auto' ? null : (Number(values.maturityLevel) as MaturityLevel);
  if (values.maturityLevel !== initial.maturityLevel) {
    if (explicitLevel !== null) patch.maturityLevel = explicitLevel;
    // Back to automatic: (re-)send the rating, the server derives the level from it.
    else if (patch.contentRating === undefined) patch.contentRating = rating;
  } else if (patch.contentRating !== undefined && explicitLevel !== null) {
    // A new rating would recompute the level: keep the level that was set by hand.
    patch.maturityLevel = explicitLevel;
  }
  const genres = parseGenres(values.genres);
  if (genres.join('\n') !== title.genres.join('\n')) patch.genres = genres;
  if (Object.keys(patch).length > 0 && !keepLocked) patch.isLocked = false;
  return patch;
}

export const MATURITY_CHOICES = MATURITY_LEVELS;
