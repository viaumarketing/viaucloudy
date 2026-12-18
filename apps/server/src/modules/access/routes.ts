import type { FastifyRequest } from 'fastify';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { InviteCode, InvitePreview, RedeemInviteRequest, SubscriptionSummary } from '@vyntrix/contracts';
import { errors } from '../../lib/errors';
import { isRestrictedSession, restrictedProfileForbidden } from '../profiles/service';
import type { Actor } from './levels';
import type { AccessModuleService } from './service';

export interface AccessRouteOptions {
  service: AccessModuleService;
}

/** request.auth is guaranteed by the `authenticate` hook; this keeps handlers free of non-null assertions. */
export function actorOf(request: FastifyRequest): Actor & { userId: string } {
  if (!request.auth) throw errors.unauthorized();
  return { userId: request.auth.userId, ip: request.ip };
}

const secured = [{ bearerAuth: [] }];
const perMinute = (max: number) => ({ rateLimit: { max, timeWindow: '1 minute' } });

/** Invite links as people use them: `/invites/{code}` (public preview) and `/invites/redeem` (signed in). */
export const accessRoutes: FastifyPluginAsyncZod<AccessRouteOptions> = async (app, { service }) => {
  app.get(
    '/invites/:code',
    {
      config: perMinute(30),
      schema: {
        tags: ['access'],
        summary: 'What an invite link gives (404 invite_invalid when it cannot be used)',
        params: z.object({ code: InviteCode }),
        response: { 200: InvitePreview },
      },
    },
    async (request) => service.invites.preview(request.params.code),
  );

  app.post(
    '/invites/redeem',
    {
      config: perMinute(10),
      onRequest: [
        app.authenticate,
        async (request: FastifyRequest) => {
          if (!request.auth) throw errors.unauthorized();
          // Kids and teen profiles watch; joining with an invite is the account holder's decision.
          if (await isRestrictedSession(app.db, request.auth)) throw restrictedProfileForbidden('Using an invite link');
        },
      ],
      schema: {
        tags: ['access'],
        summary: 'Use an invite link with the signed-in account (replaces its access)',
        security: secured,
        body: RedeemInviteRequest,
        response: { 200: SubscriptionSummary },
      },
    },
    async (request) => {
      const actor = actorOf(request);
      return service.redeemInvite(actor.userId, request.body.code, actor);
    },
  );
};
