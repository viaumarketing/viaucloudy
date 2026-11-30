'use client';

import { formatMaturityLevel, useAdminUpdateTitle } from '@viaucloudy/app-core';
import { maturityFromRating, type AdminTitleDetail } from '@viaucloudy/contracts';
import { useEffect, useState, type FormEvent } from 'react';
import { Alert, Button, Checkbox, FormField, Input, Select, Textarea, useToast } from '@/components/ui';
import { describeError, fieldErrors } from '@/lib/errors';
import {
  MATURITY_CHOICES,
  titleFormToPatch,
  titleToForm,
  validateTitleForm,
  type TitleFormErrors,
  type TitleFormValues,
} from './title-form';

/** Metadata edit form of a title. Saving locks the title unless "Keep my edits" is switched off. */
export function TitleEditForm({ title }: { title: AdminTitleDetail }) {
  const update = useAdminUpdateTitle();
  const { success } = useToast();
  const [values, setValues] = useState<TitleFormValues>(() => titleToForm(title));
  const [errors, setErrors] = useState<TitleFormErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [keepLocked, setKeepLocked] = useState(true);

  // A refresh / match / save elsewhere changed the title: start again from what the server has.
  const version = `${title.id}:${title.updatedAt}`;
  useEffect(() => {
    setValues(titleToForm(title));
    setErrors({});
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reset per server version only
  }, [version]);

  const set = <K extends keyof TitleFormValues>(key: K, value: TitleFormValues[K]) => {
    setValues((v) => ({ ...v, [key]: value }));
    setErrors((e) => ({ ...e, [key]: undefined }));
  };
  const patch = titleFormToPatch(title, values, { keepLocked });
  const dirty = Object.keys(patch).some((k) => k !== 'isLocked');
  const derived = values.contentRating.trim() ? maturityFromRating(values.contentRating) : maturityFromRating(null);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const found = validateTitleForm(values);
    setErrors(found);
    setFormError(null);
    if (Object.keys(found).length > 0 || !dirty) return;
    update.mutate(
      { id: title.id, input: patch },
      {
        onSuccess: () => success('Details saved', keepLocked ? 'The title is locked: refreshes only fill empty fields.' : undefined),
        onError: (error) => {
          const fields = fieldErrors(error) as TitleFormErrors;
          if (Object.keys(fields).length) setErrors(fields);
          setFormError(describeError(error).message);
        },
      },
    );
  };

  return (
    <form onSubmit={submit} noValidate className="grid gap-5">
      {formError && (
        <Alert variant="danger" title="The details were not saved">
          {formError}
        </Alert>
      )}
      <div className="grid gap-5 sm:grid-cols-[1fr_8rem]">
        <FormField label="Title" required error={errors.title}>
          <Input value={values.title} onChange={(e) => set('title', e.target.value)} maxLength={300} />
        </FormField>
        <FormField label="Year" error={errors.year}>
          <Input
            value={values.year}
            onChange={(e) => set('year', e.target.value.replace(/\D/g, '').slice(0, 4))}
            inputMode="numeric"
            placeholder="2021"
          />
        </FormField>
      </div>
      <FormField label="Original title" description="In the original language, if different." error={errors.originalTitle}>
        <Input value={values.originalTitle} onChange={(e) => set('originalTitle', e.target.value)} maxLength={300} />
      </FormField>
      <FormField label="Tagline" error={errors.tagline}>
        <Input value={values.tagline} onChange={(e) => set('tagline', e.target.value)} maxLength={500} />
      </FormField>
      <FormField label="Overview" error={errors.overview}>
        <Textarea value={values.overview} onChange={(e) => set('overview', e.target.value)} rows={5} maxLength={10_000} />
      </FormField>
      <div className="grid gap-5 sm:grid-cols-2">
        <FormField label="Content rating" description="The certification, e.g. PG-13, TV-MA or 12A." error={errors.contentRating}>
          <Input value={values.contentRating} onChange={(e) => set('contentRating', e.target.value)} maxLength={20} />
        </FormField>
        <FormField label="Maturity level" description="Which profiles may see it. Kids profiles see 7+ and below.">
          <Select
            value={values.maturityLevel}
            onValueChange={(v) => set('maturityLevel', v)}
            options={[
              { value: 'auto', label: `From the rating (${formatMaturityLevel(derived)})` },
              ...MATURITY_CHOICES.map((level) => ({
                value: String(level) as TitleFormValues['maturityLevel'],
                label: formatMaturityLevel(level),
              })),
            ]}
          />
        </FormField>
      </div>
      <FormField label="Genres" description="Separated by commas, e.g. Drama, Mystery." error={errors.genres}>
        <Input value={values.genres} onChange={(e) => set('genres', e.target.value)} />
      </FormField>
      <div className="flex flex-col gap-4 border-t border-border pt-5 sm:flex-row sm:items-center sm:justify-between">
        <Checkbox
          label="Keep my edits (lock the title)"
          description="Locked titles only get empty fields filled in by refreshes."
          checked={keepLocked}
          onCheckedChange={setKeepLocked}
        />
        <div className="flex gap-2">
          <Button type="button" variant="ghost" disabled={!dirty || update.isPending} onClick={() => setValues(titleToForm(title))}>
            Discard
          </Button>
          <Button type="submit" loading={update.isPending} disabled={!dirty}>
            Save details
          </Button>
        </div>
      </div>
    </form>
  );
}
