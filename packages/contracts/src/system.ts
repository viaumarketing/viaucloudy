import { z } from 'zod';

/** Contracts for the `system` domain. Owned by apps/server/src/modules/system. See docs/API.md. */

/**
 * GET /health — liveness + database check (used by Docker HEALTHCHECK and uptime monitors).
 * Answers HTTP 200 with `status: 'ok'`, or HTTP 503 with `status: 'degraded'` when the database is unreachable.
 */
export const HealthStatus = z.object({
  status: z.enum(['ok', 'degraded']),
  version: z.string(),
  uptimeSeconds: z.number().int().nonnegative(),
  database: z.enum(['ok', 'error']),
});
export type HealthStatus = z.infer<typeof HealthStatus>;

/** GET /system/info — public bootstrap information every client loads at start-up. */
export const SystemInfo = z.object({
  /** Server display name (admin setting `server.name`). */
  name: z.string(),
  version: z.string(),
  /** True while no account exists: the first registered account becomes the owner. */
  setupRequired: z.boolean(),
  /** Whether new accounts may sign up (always true while `setupRequired`). */
  registrationOpen: z.boolean(),
  billing: z.object({
    /** Stripe is configured (secret key set) — paid plans can be purchased. */
    enabled: z.boolean(),
    publishableKey: z.string().nullable(),
    currency: z.string(),
  }),
  /** Which metadata providers have credentials configured. */
  metadata: z.object({ tmdb: z.boolean(), tvdb: z.boolean() }),
  publicUrl: z.string(),
  /** Where TV users enter their sign-in code (`${publicUrl}/activate`). */
  activationUrl: z.string(),
});
export type SystemInfo = z.infer<typeof SystemInfo>;

/** One legal document as the operator provides it: their own text, a link to where it is published, or both. */
export const LegalDocument = z.object({
  /**
   * The text in Markdown, written by the operator (admin setting `legal.termsMarkdown` / `legal.privacyMarkdown`).
   * Render it as Markdown without raw HTML. Null when not provided.
   */
  markdown: z.string().nullable(),
  /** An http(s) link to the document published elsewhere (`legal.termsUrl` / `legal.privacyUrl`). Null when not provided. */
  url: z.string().nullable(),
});
export type LegalDocument = z.infer<typeof LegalDocument>;

/**
 * GET /system/legal — the operator's Terms of Use and Privacy Policy (public). Clients render `markdown` when it
 * is set, otherwise link to `url`; with neither, the document has not been provided yet.
 */
export const LegalInfo = z.object({
  /** Who runs this service (`legal.operatorName`); null → clients fall back to `SystemInfo.name`. */
  operatorName: z.string().nullable(),
  /** Contact address for legal / privacy requests (`legal.contactEmail`). */
  contactEmail: z.string().nullable(),
  terms: LegalDocument,
  privacy: LegalDocument,
});
export type LegalInfo = z.infer<typeof LegalInfo>;
