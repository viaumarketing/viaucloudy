import { routes } from '@/lib/routes';

/** Sections of Admin → Settings, in the order the NAS guides describe them. */
export const SETTINGS_SECTIONS = ['metadata', 'payments', 'email', 'transcoding', 'legal', 'general'] as const;
export type SettingsSection = (typeof SETTINGS_SECTIONS)[number];

export const isSettingsSection = (value: unknown): value is SettingsSection =>
  typeof value === 'string' && (SETTINGS_SECTIONS as readonly string[]).includes(value);

/** `/admin/settings?section=payments` */
export const adminSettingsHref = (section: SettingsSection): string =>
  `${routes.adminSettings}?section=${section}`;

/** `/admin/titles?status=unmatched` and friends (the titles table reads its filters from the URL). */
export const adminTitlesHref = (params: Record<string, string>): string => {
  const query = new URLSearchParams(params).toString();
  return query ? `${routes.adminTitles}?${query}` : routes.adminTitles;
};
