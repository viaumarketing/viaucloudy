'use client';

import { useAdminSettings, useAdminUpdateSettings, useMetadataStatus, useSession, useSystemInfo } from '@viaucloudy/app-core';
import type { AdminSettings, MetadataProviderStatus } from '@viaucloudy/contracts';
import { CircleCheck, CircleX, Copy, FlaskConical } from 'lucide-react';
import { usePathname, useSearchParams } from 'next/navigation';
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  Alert,
  Button,
  ErrorState,
  Input,
  Skeleton,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  useToast,
} from '@/components/ui';
import { useBrandName } from '@/lib/brand';
import { cn } from '@/lib/cn';
import { describeError } from '@/lib/errors';
import { AdminPage } from '../admin-ui';
import { isSettingsSection, type SettingsSection } from '../links';
import { RefreshAllMetadataButton } from '../refresh-all-button';
import { SettingInput } from './setting-inputs';
import {
  buildSettingsPatch,
  fieldState,
  fieldWithBrand,
  initialDraft,
  SETTINGS_SECTIONS,
  settingsServerErrors,
  validateSection,
  webhookUrl,
  type DraftValue,
  type SectionDraft,
  type SettingsSectionDef,
} from './settings-model';

const SAVE_ERRORS = {
  forbidden: 'Only the owner can change secret keys.',
  conflict: 'Some of these settings are set by environment variables on the server.',
  validation_failed: 'Some values were not accepted. Check the marked fields.',
};

/** Admin → Settings: Metadata, Payments, Email, Transcoding, Legal and General, each saved on its own. */
export function SettingsView() {
  const settings = useAdminSettings();
  const pathname = usePathname();
  const params = useSearchParams();
  const fromUrl = params.get('section');
  const [section, setSection] = useState<SettingsSection>(isSettingsSection(fromUrl) ? fromUrl : 'metadata');
  const [drafts, setDrafts] = useState<Partial<Record<SettingsSection, SectionDraft>>>({});
  const { isOwner } = useSession();

  useEffect(() => {
    if (isSettingsSection(fromUrl) && fromUrl !== section) setSection(fromUrl);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- follow links to another section
  }, [fromUrl]);

  // Phones show only some of the six tabs at once: keep the open one in view (also after following a link).
  const tabsRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    tabsRef.current
      ?.querySelector<HTMLElement>('[role="tab"][data-state="active"]')
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [section, settings.isSuccess]);

  const choose = (next: string) => {
    if (!isSettingsSection(next)) return;
    setSection(next);
    // Address bar only (no navigation): the section can be linked and survives a reload.
    window.history.replaceState(window.history.state, '', `${pathname}?section=${next}`);
  };

  const data = settings.data;
  const dirty = useMemo(() => {
    const out: Partial<Record<SettingsSection, boolean>> = {};
    if (!data) return out;
    for (const def of SETTINGS_SECTIONS) {
      const draft = drafts[def.id];
      out[def.id] = !!draft && Object.keys(buildSettingsPatch(def, data, draft, isOwner)).length > 0;
    }
    return out;
  }, [data, drafts, isOwner]);

  return (
    <AdminPage
      title="Settings"
      description={
        isOwner
          ? 'Changes take effect right away. Values set by environment variables on the server are shown read-only.'
          : 'Changes take effect right away. Secret keys can only be changed by the owner.'
      }
    >
      {settings.isPending ? (
        <div className="grid gap-4">
          <Skeleton className="h-10 w-full max-w-2xl" />
          <Skeleton className="h-96 rounded-xl" />
        </div>
      ) : settings.isError || !data ? (
        <ErrorState error={settings.error} title="Settings could not load" onRetry={() => void settings.refetch()} />
      ) : (
        <Tabs value={section} onValueChange={choose} className="gap-6">
          <TabsList aria-label="Settings sections" ref={tabsRef}>
            {SETTINGS_SECTIONS.map((def) => (
              <TabsTrigger key={def.id} value={def.id} className="relative">
                {def.title}
                {dirty[def.id] && (
                  <>
                    <span className="absolute -top-0.5 -right-2 size-1.5 rounded-full bg-highlight" aria-hidden="true" />
                    <span className="sr-only"> (unsaved changes)</span>
                  </>
                )}
              </TabsTrigger>
            ))}
          </TabsList>
          {SETTINGS_SECTIONS.map((def) => (
            <TabsContent key={def.id} value={def.id}>
              <SectionForm
                def={def}
                settings={data}
                isOwner={isOwner}
                draft={drafts[def.id] ?? initialDraft(def, data)}
                onDraft={(draft) => setDrafts((d) => ({ ...d, [def.id]: draft }))}
                onSaved={() => setDrafts((d) => ({ ...d, [def.id]: undefined }))}
              />
            </TabsContent>
          ))}
        </Tabs>
      )}
    </AdminPage>
  );
}

function SectionForm({
  def,
  settings,
  isOwner,
  draft,
  onDraft,
  onSaved,
}: {
  def: SettingsSectionDef;
  settings: AdminSettings;
  isOwner: boolean;
  draft: SectionDraft;
  onDraft: (draft: SectionDraft) => void;
  onSaved: () => void;
}) {
  const save = useAdminUpdateSettings();
  const brandName = useBrandName();
  const { success } = useToast();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const patch = buildSettingsPatch(def, settings, draft, isOwner);
  const changed = Object.keys(patch).length > 0;

  const set = (key: string, value: DraftValue) => {
    onDraft({ ...draft, [key]: value });
    if (errors[key]) setErrors((e) => ({ ...e, [key]: '' }));
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const found = validateSection(def, settings, draft, isOwner);
    setErrors(found);
    setFormError(null);
    if (Object.keys(found).length > 0 || !changed) return;
    save.mutate(patch, {
      onSuccess: () => {
        onSaved();
        success(`${def.title} settings saved`);
      },
      onError: (error) => {
        const fields = settingsServerErrors(error);
        setErrors(fields);
        setFormError(describeError(error, SAVE_ERRORS).message);
      },
    });
  };

  return (
    <form onSubmit={submit} noValidate aria-labelledby={`settings-${def.id}-title`} className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
      <section className="min-w-0 rounded-xl border border-border bg-surface">
        <div className="border-b border-border p-5">
          <h2 id={`settings-${def.id}-title`} className="font-display text-lg font-bold text-fg">
            {def.title}
          </h2>
          <p className="mt-0.5 text-sm text-muted">{def.description}</p>
        </div>
        <div className="grid gap-6 p-5">
          {formError && (
            <Alert variant="danger" title="Not saved">
              {formError}
            </Alert>
          )}
          {def.fields.map((field) => (
            <SettingInput
              key={field.key}
              field={fieldWithBrand(field, brandName)}
              state={fieldState(field, settings, isOwner)}
              value={draft[field.key]}
              error={errors[field.key] || undefined}
              onChange={(value) => set(field.key, value)}
            />
          ))}
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border px-5 py-4">
          {changed && <p className="mr-auto text-sm text-muted">You have unsaved changes.</p>}
          <Button variant="ghost" disabled={!changed || save.isPending} onClick={onSaved}>
            Discard
          </Button>
          <Button type="submit" loading={save.isPending} disabled={!changed}>
            Save changes
          </Button>
        </div>
      </section>
      <aside className="grid content-start gap-4">
        {def.id === 'metadata' && <MetadataTools />}
        {def.id === 'payments' && <WebhookAddress />}
        {def.id === 'transcoding' && (
          <Alert variant="info" title="Check it in Now playing">
            Play something at a lower quality than the file to force a conversion. Now playing shows the hardware
            acceleration used and the speed (above 1.0x is faster than real time).
          </Alert>
        )}
        {def.id === 'legal' && (
          <Alert variant="info" title="Your own texts">
            Subscription and cancellation terms, refunds, who runs the service and what data you keep. Get advice for
            your situation: the server software does not come with legal texts.
          </Alert>
        )}
      </aside>
    </form>
  );
}

function ProviderStatus({ name, status }: { name: string; status: MetadataProviderStatus }) {
  const ok = status.configured && status.ok;
  return (
    <li className="flex items-start gap-2.5">
      {ok ? (
        <CircleCheck className="mt-0.5 size-4.5 shrink-0 text-success" aria-hidden="true" />
      ) : (
        <CircleX className={cn('mt-0.5 size-4.5 shrink-0', status.configured ? 'text-danger' : 'text-subtle')} aria-hidden="true" />
      )}
      <div className="min-w-0">
        <p className="text-sm font-medium text-fg">
          {name}: {ok ? 'working' : status.configured ? 'not working' : 'no key'}
        </p>
        {status.error && <p className="text-xs break-words text-muted">{status.error}</p>}
      </div>
    </li>
  );
}

/** Test (GET /admin/metadata/status) and Refresh all metadata. */
function MetadataTools() {
  const [tested, setTested] = useState(false);
  const status = useMetadataStatus({ enabled: tested, staleTime: 0, retry: false });
  return (
    <section aria-labelledby="metadata-test-title" className="grid gap-3 rounded-xl border border-border bg-surface p-5">
      <h3 id="metadata-test-title" className="font-semibold text-fg">
        Check the keys
      </h3>
      <p className="text-sm text-muted">Save first, then test: the server asks TMDB and TheTVDB whether the saved keys work.</p>
      <Button
        variant="secondary"
        leftIcon={<FlaskConical aria-hidden="true" />}
        loading={status.isFetching}
        onClick={() => {
          if (tested) void status.refetch();
          else setTested(true);
        }}
        className="w-fit"
      >
        Test
      </Button>
      <div aria-live="polite">
        {status.isError ? (
          <p className="text-sm text-danger">{describeError(status.error).message}</p>
        ) : status.data ? (
          <ul className="grid grid-cols-1 gap-2">
            <ProviderStatus name="TMDB" status={status.data.tmdb} />
            <ProviderStatus name="TheTVDB" status={status.data.tvdb} />
          </ul>
        ) : null}
      </div>
      <div className="mt-1 grid gap-2 border-t border-border pt-4">
        <p className="text-sm text-muted">Added libraries before the keys? Refresh every title now.</p>
        <RefreshAllMetadataButton size="sm" />
      </div>
    </section>
  );
}

function WebhookAddress() {
  const system = useSystemInfo();
  const { success, error } = useToast();
  const url = system.data ? webhookUrl(system.data.publicUrl) : '';
  return (
    <section aria-labelledby="webhook-title" className="grid gap-3 rounded-xl border border-border bg-surface p-5">
      <h3 id="webhook-title" className="font-semibold text-fg">
        Stripe webhook
      </h3>
      <p className="text-sm text-muted">
        In Stripe → Developers → Webhooks, add an endpoint with this address and the six events from the payments guide,
        then paste its signing secret here.
      </p>
      <div className="flex gap-2">
        <Input value={url} readOnly aria-label="Webhook address" className="font-mono text-xs" onFocus={(e) => e.currentTarget.select()} />
        <Button
          variant="secondary"
          leftIcon={<Copy aria-hidden="true" />}
          disabled={!url}
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(url);
              success('Webhook address copied');
            } catch {
              error('Copy did not work', 'Select the address and copy it by hand.');
            }
          }}
        >
          Copy
        </Button>
      </div>
      {system.data && !system.data.publicUrl.startsWith('https://') && (
        <p className="text-xs text-warning">Stripe needs an https:// address that is reachable from the internet (PUBLIC_URL).</p>
      )}
    </section>
  );
}
