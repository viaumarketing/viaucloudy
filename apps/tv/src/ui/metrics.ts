/** Fixed 10-foot measurements in design px (1920×1080). Pure: shared by layout math and tests. */

/** Width of the collapsed navigation rail. */
export const RAIL_WIDTH = 132;

/** Card sizes: rows show ~5.5 landscape cards next to the rail. */
export const card = {
  landscapeWidth: 312,
  landscapeHeight: 176,
  posterWidth: 200,
  posterHeight: 300,
  gap: 24,
} as const;
