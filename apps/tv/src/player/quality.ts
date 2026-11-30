import { QUALITY_ORDER, type Quality } from '@viaucloudy/contracts';

/**
 * Qualities the viewer can pick in the player, best first: the title's own (`TitleDetail.availableQualities`, else
 * the quality playing now) up to the plan's maximum. A 540p title on a 4K plan offers 540p only, never "4K".
 * Pure, unit tested.
 */
export function qualityOptions(available: readonly Quality[], playing: Quality | null, planMax: Quality | null): Quality[] {
  const source = available.length ? available : playing ? [playing] : [];
  const cap = planMax ? QUALITY_ORDER.indexOf(planMax) : QUALITY_ORDER.length - 1;
  return [...new Set(source)]
    .filter((quality) => QUALITY_ORDER.indexOf(quality) <= cap)
    .sort((a, b) => QUALITY_ORDER.indexOf(b) - QUALITY_ORDER.indexOf(a));
}
