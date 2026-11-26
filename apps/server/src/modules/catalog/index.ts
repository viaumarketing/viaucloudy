import type { FastifyRequest } from 'fastify';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import {
  BrowseQuery,
  GenreList,
  GenresQuery,
  HistoryPage,
  HistoryQuery,
  HomeQuery,
  HomeResponse,
  MyListQuery,
  NewAndPopularResponse,
  OkResponse,
  PersonDetail,
  PersonParams,
  RateTitleRequest,
  RowPage,
  RowPageQuery,
  RowParams,
  SearchQuery,
  SearchResponse,
  SeasonEpisodes,
  SeasonParams,
  SimilarQuery,
  TitleCardList,
  TitleCardPage,
  TitleDetail,
  TitleIdParams,
  TitleParams,
} from '@viaucloudy/contracts';
import { viewerFromRequest } from '../../services/visibility';
import { addToMyList, browse, hideFromContinueWatching, history, myListPage, rateTitle, removeFromMyList } from './activity';
import { cardsInOrder } from './cards';
import type { CatalogContext } from './context';
import { buildHome, buildNewAndPopular } from './home';
import { resolveRow, rowIds, visibleGenreCounts } from './rows';
import { search } from './search';
import { personDetail, seasonEpisodes, similarTitles, titleDetail } from './titles';

/**
 * `catalog` module — the browsing experience: home rows + billboard, row pagination, New & Popular, browse,
 * genres, title details / seasons / similar, search, people, My List, ratings, Continue Watching and history.
 *
 * Every route requires a selected profile and an active subscription, and every title query goes through
 * `titleVisibility()` (maturity level, plan libraries, hidden titles, playable media). Per-profile data is
 * always scoped to the profile of the access token (validated against the account by `requireProfile`).
 */
const catalogModule: FastifyPluginAsyncZod = async (app) => {
  const guard = [app.authenticate, app.requireProfile, app.requireEntitlement];

  const ctx = (request: FastifyRequest): CatalogContext => ({
    db: app.db,
    viewer: viewerFromRequest(request),
    profileName: request.profile!.name,
    maxQuality: request.entitlements!.maxQuality,
    now: new Date(),
  });

  // ---- home, rows, new & popular -------------------------------------------------------------------------

  app.get(
    '/catalog/home',
    { schema: { querystring: HomeQuery, response: { 200: HomeResponse } }, onRequest: guard },
    async (request) => buildHome(ctx(request), request.query.type),
  );

  app.get(
    '/catalog/rows/:rowId',
    { schema: { params: RowParams, querystring: RowPageQuery, response: { 200: RowPage } }, onRequest: guard },
    async (request) => {
      const c = ctx(request);
      const def = await resolveRow(c, request.params.rowId);
      const page = await rowIds(c, def, request.query.cursor, request.query.limit);
      const cards = await cardsInOrder(c, page.ids);
      return {
        ...page.header,
        items: cards.map((card) => ({ ...card, ...page.extras.get(card.id) })),
        nextCursor: page.nextCursor,
      };
    },
  );

  app.get(
    '/catalog/new-and-popular',
    { schema: { response: { 200: NewAndPopularResponse } }, onRequest: guard },
    async (request) => buildNewAndPopular(ctx(request), await app.services.settings.get('server.name')),
  );

  // ---- browse & genres -----------------------------------------------------------------------------------

  app.get(
    '/catalog/browse',
    { schema: { querystring: BrowseQuery, response: { 200: TitleCardPage } }, onRequest: guard },
    async (request) => browse(ctx(request), request.query),
  );

  app.get(
    '/catalog/genres',
    { schema: { querystring: GenresQuery, response: { 200: GenreList } }, onRequest: guard },
    async (request) => {
      const counts = await visibleGenreCounts(ctx(request), request.query.type);
      return counts
        .map(({ id, name, slug }) => ({ id, name, slug }))
        .sort((a, b) => a.name.localeCompare(b.name));
    },
  );

  // ---- titles --------------------------------------------------------------------------------------------

  app.get(
    '/titles/:id',
    { schema: { params: TitleParams, response: { 200: TitleDetail } }, onRequest: guard },
    async (request) => titleDetail(ctx(request), request.params.id),
  );

  app.get(
    '/titles/:id/seasons/:seasonNumber',
    { schema: { params: SeasonParams, response: { 200: SeasonEpisodes } }, onRequest: guard },
    async (request) => seasonEpisodes(ctx(request), request.params.id, request.params.seasonNumber),
  );

  app.get(
    '/titles/:id/similar',
    { schema: { params: TitleParams, querystring: SimilarQuery, response: { 200: TitleCardList } }, onRequest: guard },
    async (request) => similarTitles(ctx(request), request.params.id, request.query.limit),
  );

  app.put(
    '/titles/:id/rating',
    { schema: { params: TitleParams, body: RateTitleRequest, response: { 200: OkResponse } }, onRequest: guard },
    async (request) => {
      await rateTitle(ctx(request), request.params.id, request.body.rating);
      return { ok: true as const };
    },
  );

  // ---- search & people -----------------------------------------------------------------------------------

  app.get(
    '/search',
    { schema: { querystring: SearchQuery, response: { 200: SearchResponse } }, onRequest: guard },
    async (request) => search(ctx(request), request.query.q, request.query.limit),
  );

  app.get(
    '/people/:id',
    { schema: { params: PersonParams, response: { 200: PersonDetail } }, onRequest: guard },
    async (request) => personDetail(ctx(request), request.params.id),
  );

  // ---- My List, Continue Watching, history ---------------------------------------------------------------

  app.get(
    '/my-list',
    { schema: { querystring: MyListQuery, response: { 200: TitleCardPage } }, onRequest: guard },
    async (request) => myListPage(ctx(request), request.query.cursor, request.query.limit),
  );

  app.put(
    '/my-list/:titleId',
    { schema: { params: TitleIdParams, response: { 200: OkResponse } }, onRequest: guard },
    async (request) => {
      await addToMyList(ctx(request), request.params.titleId);
      return { ok: true as const };
    },
  );

  app.delete(
    '/my-list/:titleId',
    { schema: { params: TitleIdParams, response: { 200: OkResponse } }, onRequest: guard },
    async (request) => {
      await removeFromMyList(ctx(request), request.params.titleId);
      return { ok: true as const };
    },
  );

  app.delete(
    '/continue-watching/:titleId',
    { schema: { params: TitleIdParams, response: { 200: OkResponse } }, onRequest: guard },
    async (request) => {
      await hideFromContinueWatching(ctx(request), request.params.titleId);
      return { ok: true as const };
    },
  );

  app.get(
    '/history',
    { schema: { querystring: HistoryQuery, response: { 200: HistoryPage } }, onRequest: guard },
    async (request) => history(ctx(request), request.query.cursor, request.query.limit),
  );
};

export default catalogModule;
