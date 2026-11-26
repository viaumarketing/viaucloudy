import { DEMO_MOVIES } from './movies';
import { DEMO_PEOPLE } from './people';
import { DEMO_SHOWS } from './shows';
import type { DemoCatalog } from './types';

export const DEMO_CATALOG: DemoCatalog = {
  people: DEMO_PEOPLE,
  movies: DEMO_MOVIES,
  shows: DEMO_SHOWS,
  collections: [
    {
      name: 'Weekend Watch Party',
      description: 'Crowd-pleasers picked by the ViauCloudy crew for your next movie night.',
      titles: ['lanternfall', 'meridian-drift', 'northbound-static', 'sunday-kites', 'pocket-dragons', 'nebula-couriers'],
    },
  ],
};

export * from './accounts';
export * from './types';
