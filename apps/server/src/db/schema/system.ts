import { jsonb, pgTable, text } from 'drizzle-orm/pg-core';
import { updatedAt } from './_shared';

/**
 * Runtime-editable settings (admin dashboard → Settings). Values are JSON.
 * Secrets (API keys) are stored here too; the admin API must mask them on read.
 * Typed access goes through services/settings.ts — never read this table directly from modules.
 */
export const settings = pgTable('settings', {
  key: text('key').primaryKey(),
  value: jsonb('value').$type<unknown>().notNull(),
  updatedAt: updatedAt(),
});
