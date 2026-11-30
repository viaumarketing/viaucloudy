'use client';

import { formatMoney, useAdminCreatePlan, useAdminUpdatePlan, useLibraries, useSystemInfo } from '@viaucloudy/app-core';
import { QUALITY_ORDER, type AdminPlan, type BillingInterval, type Quality } from '@viaucloudy/contracts';
import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import {
  Alert,
  Button,
  Checkbox,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  FormField,
  Input,
  Select,
  Switch,
  Textarea,
  useToast,
} from '@/components/ui';
import { useBrandName } from '@/lib/brand';
import { describeError, fieldErrors } from '@/lib/errors';
import {
  changesStripePrice,
  emptyPlanForm,
  parsePrice,
  planToForm,
  slugify,
  toCreatePlanInput,
  toUpdatePlanInput,
  validatePlanForm,
  type PlanFormErrors,
  type PlanFormValues,
} from './plan-form';

const QUALITY_LABELS: Record<Quality, string> = {
  '480p': 'SD (480p)',
  '720p': 'HD (720p)',
  '1080p': 'Full HD (1080p)',
  '2160p': '4K (2160p)',
};

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <fieldset className="grid gap-4 border-t border-border pt-5 first:border-0 first:pt-0">
      <legend className="float-left mb-1 w-full text-xs font-semibold tracking-wide text-subtle uppercase">{title}</legend>
      {children}
    </fieldset>
  );
}

/** Create / edit a plan: price, limits, libraries, storefront presentation. */
export function PlanDialog({
  open,
  onOpenChange,
  plan,
  nextSortOrder = 0,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  plan?: AdminPlan | null;
  nextSortOrder?: number;
}) {
  const system = useSystemInfo();
  const brandName = useBrandName();
  const libraries = useLibraries({ enabled: open });
  const create = useAdminCreatePlan();
  const update = useAdminUpdatePlan();
  const { success } = useToast();
  const [values, setValues] = useState<PlanFormValues>(() => emptyPlanForm());
  const [errors, setErrors] = useState<PlanFormErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [slugTouched, setSlugTouched] = useState(false);
  const pending = create.isPending || update.isPending;
  const currencyDefault = system.data?.billing.currency ?? 'usd';

  useEffect(() => {
    if (!open) return;
    setValues(plan ? planToForm(plan) : emptyPlanForm(currencyDefault, nextSortOrder));
    setErrors({});
    setFormError(null);
    setSlugTouched(!!plan);
  }, [open, plan, currencyDefault, nextSortOrder]);

  const set = <K extends keyof PlanFormValues>(key: K, value: PlanFormValues[K]) => {
    setValues((v) => ({ ...v, [key]: value }));
    setErrors((e) => ({ ...e, [key]: undefined }));
  };

  const priceCents = parsePrice(values.price, /^[a-z]{3}$/i.test(values.currency) ? values.currency : 'usd');
  const patch = plan && Object.keys(validatePlanForm(values)).length === 0 ? toUpdatePlanInput(plan, values) : null;
  const newStripePrice = !!plan?.stripePriceId && !!patch && changesStripePrice(patch);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const found = validatePlanForm(values);
    setErrors(found);
    setFormError(null);
    if (Object.keys(found).length > 0) return;
    const onError = (error: unknown) => {
      const fields = fieldErrors(error) as PlanFormErrors;
      if (Object.keys(fields).length) setErrors(fields);
      setFormError(
        describeError(error, {
          conflict: 'Another plan already uses this plan id. Choose a different one.',
          payment_provider_error: 'Stripe did not accept the change. Check the payment keys and try again.',
        }).message,
      );
    };
    if (plan) {
      const input = toUpdatePlanInput(plan, values);
      if (Object.keys(input).length === 0) {
        onOpenChange(false);
        return;
      }
      update.mutate(
        { id: plan.id, input },
        {
          onSuccess: (saved) => {
            success(`${saved.name} saved`, changesStripePrice(input) && saved.stripePriceId ? 'New subscribers pay the new price.' : undefined);
            onOpenChange(false);
          },
          onError,
        },
      );
    } else {
      create.mutate(toCreatePlanInput(values), {
        onSuccess: (saved) => {
          success(`${saved.name} created`, saved.isActive ? 'It is on the plans page now.' : 'It stays hidden until you activate it.');
          onOpenChange(false);
        },
        onError,
      });
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !pending && onOpenChange(next)}>
      <DialogContent size="2xl">
        <DialogHeader>
          <DialogTitle>{plan ? `Edit ${plan.name}` : 'New plan'}</DialogTitle>
          <DialogDescription>
            {plan && plan.subscriberCount > 0
              ? `${plan.subscriberCount} ${plan.subscriberCount === 1 ? 'member has' : 'members have'} this plan. Limit changes apply to them at once.`
              : 'What customers see on the plans page and what the plan allows.'}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} noValidate className="grid gap-5">
          {formError && (
            <Alert variant="danger" title="The plan was not saved">
              {formError}
            </Alert>
          )}
          <Section title="Plan">
            <div className="grid gap-4 sm:grid-cols-2">
              <FormField label="Name" required error={errors.name}>
                <Input
                  value={values.name}
                  maxLength={60}
                  onChange={(e) => {
                    const name = e.target.value;
                    setValues((v) => ({ ...v, name, slug: slugTouched ? v.slug : slugify(name) }));
                    setErrors((er) => ({ ...er, name: undefined, slug: undefined }));
                  }}
                />
              </FormField>
              <FormField label="Plan id" required description="Used in links, e.g. /signup?plan=standard." error={errors.slug}>
                <Input
                  value={values.slug}
                  maxLength={40}
                  onChange={(e) => {
                    setSlugTouched(true);
                    set('slug', e.target.value.toLowerCase());
                  }}
                />
              </FormField>
            </div>
            <FormField label="Description" error={errors.description}>
              <Textarea rows={2} maxLength={1000} value={values.description} onChange={(e) => set('description', e.target.value)} />
            </FormField>
          </Section>

          <Section title="Pricing">
            <div className="grid gap-4 sm:grid-cols-4">
              <FormField
                label="Price"
                required
                error={errors.price}
                description={priceCents === 0 ? 'Free: starts without payment.' : priceCents ? formatMoney(priceCents, values.currency || 'usd') : undefined}
              >
                <Input value={values.price} inputMode="decimal" placeholder="9.99" onChange={(e) => set('price', e.target.value)} />
              </FormField>
              <FormField label="Currency" required error={errors.currency}>
                <Input value={values.currency} maxLength={3} onChange={(e) => set('currency', e.target.value.toLowerCase())} />
              </FormField>
              <FormField label="Interval">
                <Select<BillingInterval>
                  value={values.interval}
                  onValueChange={(v) => set('interval', v)}
                  options={[
                    { value: 'month', label: 'Monthly' },
                    { value: 'year', label: 'Yearly' },
                  ]}
                />
              </FormField>
              <FormField label="Trial days" error={errors.trialDays} description="0 = no free trial.">
                <Input value={values.trialDays} inputMode="numeric" onChange={(e) => set('trialDays', e.target.value.replace(/\D/g, ''))} />
              </FormField>
            </div>
            {newStripePrice && (
              <Alert variant="info">Changing the price creates a new Stripe Price. Existing subscribers keep paying their current price.</Alert>
            )}
          </Section>

          <Section title="Limits">
            <div className="grid gap-4 sm:grid-cols-3">
              <FormField label="Screens at once" required error={errors.maxStreams}>
                <Input value={values.maxStreams} inputMode="numeric" onChange={(e) => set('maxStreams', e.target.value.replace(/\D/g, ''))} />
              </FormField>
              <FormField label="Profiles" required error={errors.maxProfiles}>
                <Input value={values.maxProfiles} inputMode="numeric" onChange={(e) => set('maxProfiles', e.target.value.replace(/\D/g, ''))} />
              </FormField>
              <FormField label="Maximum quality">
                <Select<Quality>
                  value={values.maxQuality}
                  onValueChange={(v) => set('maxQuality', v)}
                  options={QUALITY_ORDER.map((q) => ({ value: q, label: QUALITY_LABELS[q] }))}
                />
              </FormField>
            </div>
            <div className="grid gap-4 sm:grid-cols-[1fr_12rem] sm:items-start">
              <Switch
                label="Downloads"
                description={`For offline viewing in apps that support it. No ${brandName} app downloads titles yet, so customers do not see this setting.`}
                checked={values.downloadsEnabled}
                onCheckedChange={(checked) => {
                  set('downloadsEnabled', checked);
                  if (checked && values.maxDownloadDevices === '0') set('maxDownloadDevices', '2');
                }}
              />
              {values.downloadsEnabled && (
                <FormField label="Download devices" error={errors.maxDownloadDevices}>
                  <Input
                    value={values.maxDownloadDevices}
                    inputMode="numeric"
                    onChange={(e) => set('maxDownloadDevices', e.target.value.replace(/\D/g, ''))}
                  />
                </FormField>
              )}
            </div>
          </Section>

          <Section title="Included libraries">
            <Switch
              label="Only some libraries"
              description="Off: every library, including ones you add later."
              checked={values.restrictLibraries}
              onCheckedChange={(checked) => set('restrictLibraries', checked)}
            />
            {values.restrictLibraries && (
              <div className="grid gap-2 rounded-lg border border-border p-3 sm:grid-cols-2">
                {(libraries.data ?? []).map((lib) => (
                  <Checkbox
                    key={lib.id}
                    label={lib.name}
                    description={lib.type === 'movies' ? 'Movies' : 'TV Shows'}
                    checked={values.libraryIds.includes(lib.id)}
                    onCheckedChange={(checked) =>
                      set('libraryIds', checked ? [...values.libraryIds, lib.id] : values.libraryIds.filter((id) => id !== lib.id))
                    }
                  />
                ))}
                {libraries.data?.length === 0 && <p className="text-sm text-muted">No libraries yet.</p>}
                {errors.libraryIds && (
                  <p role="alert" className="text-xs font-medium text-danger sm:col-span-2">
                    {errors.libraryIds}
                  </p>
                )}
              </div>
            )}
          </Section>

          <Section title="Plans page">
            <FormField label="Features" description="One per line, shown as a checklist on the plans page (at most 20)." error={errors.features}>
              <Textarea rows={4} value={values.features} onChange={(e) => set('features', e.target.value)} placeholder={'Watch on 2 screens at once\nFull HD'} />
            </FormField>
            <div className="grid gap-4 sm:grid-cols-3 sm:items-start">
              <Switch label="Featured" description="Highlighted as the recommended plan." checked={values.isFeatured} onCheckedChange={(c) => set('isFeatured', c)} />
              <Switch label="Active" description="Inactive plans are hidden; members keep them." checked={values.isActive} onCheckedChange={(c) => set('isActive', c)} />
              <FormField label="Sort order" error={errors.sortOrder} description="Lower comes first.">
                <Input value={values.sortOrder} inputMode="numeric" onChange={(e) => set('sortOrder', e.target.value.replace(/[^\d-]/g, ''))} />
              </FormField>
            </div>
          </Section>

          <DialogFooter>
            <DialogClose asChild>
              <Button variant="ghost" disabled={pending}>
                Cancel
              </Button>
            </DialogClose>
            <Button type="submit" loading={pending}>
              {plan ? 'Save plan' : 'Create plan'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
