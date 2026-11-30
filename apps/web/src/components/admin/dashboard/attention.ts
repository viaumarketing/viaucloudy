import type {
  AdminJobQueue,
  AdminSettings,
  AdminStats,
  LegalInfo,
  Library,
  SystemInfo,
} from '@viaucloudy/contracts';
import { resolveBrandName } from '@/lib/brand';
import { routes } from '@/lib/routes';
import { adminSettingsHref, adminTitlesHref } from '../links';

export interface AttentionItem {
  id: string;
  /** `setup`: a step of the first-run setup; `problem`: something broke or needs a decision. */
  kind: 'setup' | 'problem';
  title: string;
  description: string;
  href: string;
  actionLabel: string;
}

export interface AttentionInput {
  stats?: AdminStats;
  system?: SystemInfo;
  settings?: AdminSettings;
  libraries?: Library[];
  jobs?: AdminJobQueue[];
  legal?: LegalInfo;
  /** At least one title whose metadata lookup failed (provider outage). */
  hasFailedTitles?: boolean;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en')} ${n === 1 ? one : many}`;

/**
 * What the owner should look at, most important first: problems (unmatched titles, failed scans and jobs,
 * overdue payments), then setup steps that are still open (metadata keys, payments, e-mail, legal texts).
 * Items whose data has not loaded yet are left out rather than guessed.
 */
export function attentionItems(input: AttentionInput): AttentionItem[] {
  const problems: AttentionItem[] = [];
  const setup: AttentionItem[] = [];
  const { stats, system, settings, libraries, jobs, legal } = input;

  if (libraries && libraries.length === 0) {
    setup.push({
      id: 'no-libraries',
      kind: 'setup',
      title: 'Add your first library',
      description: `Point ${resolveBrandName(system?.name)} at your movie and TV folders. The first scan starts right away.`,
      href: `${routes.adminLibraries}?add=1`,
      actionLabel: 'Add library',
    });
  }

  if (stats && stats.library.unmatchedTitles > 0) {
    problems.push({
      id: 'unmatched-titles',
      kind: 'problem',
      title: `${plural(stats.library.unmatchedTitles, 'unmatched title')}`,
      description: 'TMDB / TheTVDB could not identify them, so they have no poster or description yet.',
      href: adminTitlesHref({ status: 'unmatched' }),
      actionLabel: 'Fix matches',
    });
  }
  if (input.hasFailedTitles) {
    problems.push({
      id: 'failed-titles',
      kind: 'problem',
      title: 'Metadata refresh failed for some titles',
      description: 'The provider did not answer. They are retried daily, or refresh them by hand.',
      href: adminTitlesHref({ status: 'failed' }),
      actionLabel: 'Review titles',
    });
  }
  if (stats && stats.library.unmatched > 0) {
    problems.push({
      id: 'unmatched-files',
      kind: 'problem',
      title: `${plural(stats.library.unmatched, 'file')} could not be placed`,
      description: 'The scanner did not recognise the name. Assign them to a title or rename them.',
      href: `${routes.adminLibraries}#unmatched-files`,
      actionLabel: 'Review files',
    });
  }
  for (const library of libraries ?? []) {
    const errors = library.scan.lastSummary?.errors ?? 0;
    if (errors > 0) {
      problems.push({
        id: `scan-errors-${library.id}`,
        kind: 'problem',
        title: `Last scan of ${library.name} had ${plural(errors, 'error')}`,
        description: 'Files that could not be read (ffprobe failures) or folders that were not accessible.',
        href: routes.adminLibrary(library.id),
        actionLabel: 'Open library',
      });
    }
  }
  if (stats && stats.library.missingFiles > 0) {
    problems.push({
      id: 'missing-files',
      kind: 'problem',
      title: `${plural(stats.library.missingFiles, 'file')} missing from disk`,
      description: 'They were moved or deleted since the last scan. Check that the NAS share is mounted.',
      href: routes.adminLibraries,
      actionLabel: 'Open libraries',
    });
  }
  const failedJobs = (jobs ?? []).filter((job) => job.failed > 0);
  if (failedJobs.length > 0) {
    const total = failedJobs.reduce((sum, job) => sum + job.failed, 0);
    problems.push({
      id: 'failed-jobs',
      kind: 'problem',
      title: `${plural(total, 'background job')} failed`,
      description: `In ${failedJobs.map((j) => j.name).join(', ')}. The server log has the details.`,
      href: routes.adminJobs,
      actionLabel: 'Open jobs',
    });
  }
  if (stats && stats.subscriptions.pastDue > 0) {
    problems.push({
      id: 'past-due',
      kind: 'problem',
      title: `${plural(stats.subscriptions.pastDue, 'payment')} overdue`,
      description: 'Stripe is retrying the card. Members keep access until Stripe gives up.',
      href: routes.adminUsers,
      actionLabel: 'Open users',
    });
  }

  if (system && !system.metadata.tmdb) {
    setup.push({
      id: 'metadata-keys',
      kind: 'setup',
      title: 'Metadata keys are not set up',
      description: 'Without a TMDB API key titles get no posters or descriptions.',
      href: adminSettingsHref('metadata'),
      actionLabel: 'Add keys',
    });
  }
  if (system && !system.billing.enabled) {
    setup.push({
      id: 'payments',
      kind: 'setup',
      title: 'Payments are not set up',
      description: 'Connect Stripe to sell plans. Free plans and complimentary subscriptions work without it.',
      href: adminSettingsHref('payments'),
      actionLabel: 'Set up payments',
    });
  }
  if (settings && !settings.secretsSet.includes('mail.smtpUrl')) {
    setup.push({
      id: 'email',
      kind: 'setup',
      title: 'E-mail is not set up',
      description: 'Password resets and account e-mails are only written to the server log.',
      href: adminSettingsHref('email'),
      actionLabel: 'Set up e-mail',
    });
  }
  if (legal && !legal.terms.markdown && !legal.terms.url && !legal.privacy.markdown && !legal.privacy.url) {
    setup.push({
      id: 'legal',
      kind: 'setup',
      title: 'Terms of use and privacy policy are missing',
      description: 'Paying customers need your own texts before you sell subscriptions.',
      href: adminSettingsHref('legal'),
      actionLabel: 'Add texts',
    });
  }
  return [...problems, ...setup];
}
