'use client';

import { useAdminCreatePlan, useAdminPlans, useAdminUpdatePlan, useLibraries } from '@vyntrix/app-core';
import { QUALITY_ORDER, type AdminPlan, type Quality } from '@vyntrix/contracts';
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
import { fieldErrors } from '@/lib/errors';
import { refusalMessage } from '../errors';
import {
  emptyPlanForm,
  formatAccountCount,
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

/** Create / edit an access level: screens, profiles, quality, downloads, libraries, default for new sign-ups. */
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
  const brandName = useBrandName();
  const libraries = useLibraries({ enabled: open });
  const plans = useAdminPlans({ enabled: open });
  const create = useAdminCreatePlan();
  const update = useAdminUpdatePlan();
  const { success } = useToast();
  const [values, setValues] = useState<PlanFormValues>(() => emptyPlanForm());
  const [errors, setErrors] = useState<PlanFormErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [slugTouched, setSlugTouched] = useState(false);
  const pending = create.isPending || update.isPending;
  const currentDefault = (plans.data ?? []).find((p) => p.isDefault && p.id !== plan?.id);

  useEffect(() => {
    if (!open) return;
    setValues(plan ? planToForm(plan) : emptyPlanForm(nextSortOrder));
    setErrors({});
    setFormError(null);
    setSlugTouched(!!plan);
  }, [open, plan, nextSortOrder]);

  const set = <K extends keyof PlanFormValues>(key: K, value: PlanFormValues[K]) => {
    setValues((v) => ({ ...v, [key]: value }));
    setErrors((e) => ({ ...e, [key]: undefined }));
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const found = validatePlanForm(values);
    setErrors(found);
    setFormError(null);
    if (Object.keys(found).length > 0) return;
    const onError = (error: unknown) => {
      const fields = fieldErrors(error) as PlanFormErrors;
      if (Object.keys(fields).length) setErrors(fields);
      setFormError(refusalMessage(error));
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
            success(`${saved.name} saved`, saved.subscriberCount > 0 ? 'The changes apply to everyone who has it.' : undefined);
            onOpenChange(false);
          },
          onError,
        },
      );
    } else {
      create.mutate(toCreatePlanInput(values), {
        onSuccess: (saved) => {
          success(`${saved.name} created`, saved.isActive ? 'You can give it to people now.' : 'Activate it to give it to people.');
          onOpenChange(false);
        },
        onError,
      });
    }
  };

  const defaultDescription = !values.isActive
    ? 'Only an active level can be the default.'
    : values.isDefault && currentDefault
      ? `People who sign up on their own get this level instead of ${currentDefault.name}.`
      : 'People who sign up on their own get this level (when Anyone can sign up is on in Settings). Only one level can be the default.';

  return (
    <Dialog open={open} onOpenChange={(next) => !pending && onOpenChange(next)}>
      <DialogContent size="2xl">
        <DialogHeader>
          <DialogTitle>{plan ? `Edit ${plan.name}` : 'New access level'}</DialogTitle>
          <DialogDescription>
            {plan && plan.subscriberCount > 0
              ? `${formatAccountCount(plan.subscriberCount)} ${plan.subscriberCount === 1 ? 'has' : 'have'} this level. Changes apply to them right away.`
              : 'What people with this level can watch, and on how many screens.'}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} noValidate className="grid gap-5">
          {formError && (
            <Alert variant="danger" title="The access level was not saved">
              {formError}
            </Alert>
          )}
          <Section title="Access level">
            <div className="grid gap-4 sm:grid-cols-2">
              <FormField label="Name" required error={errors.name}>
                <Input
                  value={values.name}
                  maxLength={60}
                  placeholder="Family"
                  onChange={(e) => {
                    const name = e.target.value;
                    setValues((v) => ({ ...v, name, slug: slugTouched ? v.slug : slugify(name) }));
                    setErrors((er) => ({ ...er, name: undefined, slug: undefined }));
                  }}
                />
              </FormField>
              <FormField
                label="Short id"
                required
                description="Filled in from the name. Lowercase letters, digits and dashes."
                error={errors.slug}
              >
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
            <FormField label="Description" description="Optional. A few words about what it includes." error={errors.description}>
              <Textarea rows={2} maxLength={1000} value={values.description} onChange={(e) => set('description', e.target.value)} />
            </FormField>
          </Section>

          <Section title="Limits">
            <div className="grid gap-4 sm:grid-cols-3">
              <FormField label="Screens at once" required error={errors.maxStreams}>
                <Input value={values.maxStreams} inputMode="numeric" onChange={(e) => set('maxStreams', e.target.value.replace(/\D/g, ''))} />
              </FormField>
              <FormField label="Profiles" required error={errors.maxProfiles}>
                <Input value={values.maxProfiles} inputMode="numeric" onChange={(e) => set('maxProfiles', e.target.value.replace(/\D/g, ''))} />
              </FormField>
              <FormField label="Best picture quality">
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
                description={`For offline viewing in apps that support it. No ${brandName} app downloads titles yet, so viewers do not see this setting.`}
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

          <Section title="Libraries">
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

          <Section title="Who gets it">
            <div className="grid gap-4 sm:grid-cols-2 sm:items-start">
              <Switch
                label="Active"
                description="Inactive levels cannot be given to anyone new. People who have one keep it."
                checked={values.isActive}
                onCheckedChange={(checked) => {
                  setValues((v) => ({ ...v, isActive: checked, isDefault: checked ? v.isDefault : false }));
                  setErrors((e) => ({ ...e, isActive: undefined, isDefault: undefined }));
                }}
              />
              <div className="grid gap-1">
                <Switch
                  label="Default for new sign-ups"
                  description={defaultDescription}
                  checked={values.isDefault}
                  disabled={!values.isActive}
                  onCheckedChange={(checked) => set('isDefault', checked)}
                />
                {errors.isDefault && (
                  <p role="alert" className="text-xs font-medium text-danger">
                    {errors.isDefault}
                  </p>
                )}
              </div>
            </div>
            <FormField label="Sort order" error={errors.sortOrder} description="Lower comes first in lists." className="sm:w-48">
              <Input value={values.sortOrder} inputMode="numeric" onChange={(e) => set('sortOrder', e.target.value.replace(/[^\d-]/g, ''))} />
            </FormField>
          </Section>

          <DialogFooter>
            <DialogClose asChild>
              <Button variant="ghost" disabled={pending}>
                Cancel
              </Button>
            </DialogClose>
            <Button type="submit" loading={pending}>
              {plan ? 'Save changes' : 'Create access level'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
