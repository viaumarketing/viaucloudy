'use client';

import { useAdminSettings, useCreateLibrary, useUpdateLibrary } from '@viaucloudy/app-core';
import type { Library, LibraryType } from '@viaucloudy/contracts';
import { Folder, FolderPlus, X } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import {
  Alert,
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  FormField,
  IconButton,
  Input,
  RadioGroup,
  Select,
  Switch,
  useToast,
} from '@/components/ui';
import { describeError } from '@/lib/errors';
import { formatScanInterval, SCAN_INTERVALS } from '../format';
import { PathText } from '../admin-ui';
import { FolderBrowserDialog } from './folder-browser-dialog';
import {
  defaultProvider,
  emptyLibraryForm,
  libraryServerError,
  libraryToForm,
  toCreateLibraryRequest,
  toUpdateLibraryRequest,
  validateLibraryForm,
  type LibraryFormErrors,
  type LibraryFormValues,
} from './library-form';

const TYPE_OPTIONS = [
  { value: 'movies' as const, label: 'Movies', description: 'One folder per movie, e.g. /media/Movies' },
  { value: 'shows' as const, label: 'TV Shows', description: 'Show folders with Season folders, e.g. /media/Shows' },
];

/** Add library / Edit library dialog. `library` set = edit. */
export function LibraryDialog({
  open,
  onOpenChange,
  library,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  library?: Library | null;
  onCreated?: (library: Library) => void;
}) {
  const settings = useAdminSettings({ enabled: open && !library });
  const create = useCreateLibrary();
  const update = useUpdateLibrary();
  const { success } = useToast();
  const [values, setValues] = useState<LibraryFormValues>(() => emptyLibraryForm());
  const [errors, setErrors] = useState<LibraryFormErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [browsing, setBrowsing] = useState(false);
  const editing = !!library;

  const defaultLanguage = settings.data?.values['metadata.language'];
  const defaultCountry = settings.data?.values['metadata.country'];
  // Start from the library when the dialog opens. Keyed by its id, not the object: the library page polls
  // while a scan runs, and every new copy of the library must not wipe what is being typed.
  const libraryId = library?.id ?? null;
  useEffect(() => {
    if (!open) return;
    setErrors({});
    setFormError(null);
    setValues(
      library
        ? libraryToForm(library)
        : emptyLibraryForm({
            language: typeof defaultLanguage === 'string' ? defaultLanguage : undefined,
            country: typeof defaultCountry === 'string' ? defaultCountry : undefined,
          }),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps -- see above: `library` is read when the dialog opens
  }, [open, libraryId, defaultLanguage, defaultCountry]);

  const set = <K extends keyof LibraryFormValues>(key: K, value: LibraryFormValues[K]) => {
    setValues((v) => ({ ...v, [key]: value }));
    if (key in errors) setErrors((e) => ({ ...e, [key]: undefined }));
  };

  const pending = create.isPending || update.isPending;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const found = validateLibraryForm(values);
    setErrors(found);
    setFormError(null);
    if (Object.keys(found).length > 0) return;
    const onError = (error: unknown) => {
      const fieldError = libraryServerError(error);
      if (fieldError) setErrors(fieldError);
      else setFormError(describeError(error).message);
    };
    if (library) {
      const patch = toUpdateLibraryRequest(library, values);
      if (Object.keys(patch).length === 0) {
        onOpenChange(false);
        return;
      }
      update.mutate(
        { id: library.id, input: patch },
        {
          onSuccess: (saved) => {
            success('Library saved', patch.paths ? `${saved.name} is being scanned with its new folders.` : undefined);
            onOpenChange(false);
          },
          onError,
        },
      );
    } else {
      create.mutate(toCreateLibraryRequest(values), {
        onSuccess: (created) => {
          success(`${created.name} added`, 'The first scan has started. Titles appear as they are found.');
          onOpenChange(false);
          onCreated?.(created);
        },
        onError,
      });
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !pending && onOpenChange(next)}>
      <DialogContent size="xl">
        <DialogHeader>
          <DialogTitle>{editing ? `Edit ${library.name}` : 'Add library'}</DialogTitle>
          <DialogDescription>
            {editing
              ? 'Changing the folders starts a new scan. Files stay where they are.'
              : 'Never mix movies and shows in one library. The first scan starts right away.'}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} noValidate className="grid min-w-0 gap-5 [&>*]:min-w-0">
          {formError && (
            <Alert variant="danger" title="The library was not saved">
              {formError}
            </Alert>
          )}
          <FormField label="Name" required error={errors.name}>
            <Input
              value={values.name}
              onChange={(e) => set('name', e.target.value)}
              placeholder="Movies"
              maxLength={80}
              autoComplete="off"
            />
          </FormField>

          <fieldset className="grid gap-2">
            <legend className="mb-1.5 text-sm font-medium text-fg">Type</legend>
            <RadioGroup<LibraryType>
              aria-label="Type"
              variant="cards"
              orientation="horizontal"
              className="grid-flow-row auto-cols-auto sm:grid-flow-col sm:auto-cols-fr"
              value={values.type}
              disabled={editing}
              onValueChange={(type) => {
                setValues((v) => ({ ...v, type, metadataProvider: defaultProvider(type) }));
              }}
              options={TYPE_OPTIONS}
            />
            {editing && <p className="text-xs text-muted">The type of a library cannot change. Add a new library instead.</p>}
          </fieldset>

          <div className="grid gap-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p id="library-folders-label" className="text-sm font-medium text-fg">
                Folders<span aria-hidden="true" className="ml-0.5 text-danger">*</span>
              </p>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                leftIcon={<FolderPlus aria-hidden="true" />}
                onClick={() => setBrowsing(true)}
              >
                {values.paths.length === 0 ? 'Choose folder' : 'Add another folder'}
              </Button>
            </div>
            {values.paths.length === 0 ? (
              <p className="rounded-lg border border-dashed border-border-strong px-4 py-5 text-center text-sm text-muted">
                No folder chosen yet.
              </p>
            ) : (
              <ul aria-labelledby="library-folders-label" className="grid min-w-0 gap-1.5">
                {values.paths.map((path) => (
                  <li
                    key={path}
                    className="flex min-w-0 items-center gap-3 rounded-lg border border-border bg-white/[0.03] py-1.5 pr-1.5 pl-3"
                  >
                    <Folder className="size-4 shrink-0 text-primary-hover" aria-hidden="true" />
                    <PathText path={path} className="flex-1 font-mono text-sm text-fg" />
                    <IconButton
                      size="sm"
                      label={`Remove ${path}`}
                      icon={<X aria-hidden="true" />}
                      onClick={() => set('paths', values.paths.filter((p) => p !== path))}
                    />
                  </li>
                ))}
              </ul>
            )}
            {errors.paths && (
              <p role="alert" className="text-xs font-medium text-danger">
                {errors.paths}
              </p>
            )}
          </div>

          <div className="grid gap-5 sm:grid-cols-3">
            <FormField
              label="Metadata provider"
              description={values.type === 'movies' ? 'Movies always use TMDB.' : 'TheTVDB needs a TheTVDB key, else TMDB is used.'}
            >
              <Select
                value={values.type === 'movies' ? 'tmdb' : values.metadataProvider}
                onValueChange={(v) => set('metadataProvider', v)}
                disabled={values.type === 'movies'}
                options={[
                  { value: 'tmdb', label: 'TMDB' },
                  { value: 'tvdb', label: 'TheTVDB', disabled: values.type === 'movies' },
                ]}
              />
            </FormField>
            <FormField label="Language" description="e.g. en, de, pt-BR" error={errors.language}>
              <Input value={values.language} onChange={(e) => set('language', e.target.value)} maxLength={12} autoComplete="off" />
            </FormField>
            <FormField label="Country" description="For age ratings, e.g. US" error={errors.country}>
              <Input
                value={values.country}
                onChange={(e) => set('country', e.target.value.toUpperCase())}
                maxLength={2}
                autoComplete="off"
              />
            </FormField>
          </div>

          <div className="grid gap-5 sm:grid-cols-2">
            <FormField label="Scan interval" error={errors.scanIntervalMinutes}>
              <Select
                value={String(values.scanIntervalMinutes)}
                onValueChange={(v) => set('scanIntervalMinutes', Number(v))}
                options={[...new Set([...SCAN_INTERVALS, values.scanIntervalMinutes])]
                  .sort((a, b) => a - b)
                  .map((m) => ({ value: String(m), label: formatScanInterval(m) }))}
              />
            </FormField>
            <div className="grid content-start gap-4 pt-1 sm:pt-7">
              <Switch
                label="Watch for changes"
                description="Scan as soon as files are added or removed."
                checked={values.watchForChanges}
                onCheckedChange={(checked) => set('watchForChanges', checked)}
              />
            </div>
          </div>
          {editing && (
            <Switch
              label="Enabled"
              description="Disabled libraries are hidden from viewers and not scanned."
              checked={values.isEnabled}
              onCheckedChange={(checked) => set('isEnabled', checked)}
            />
          )}

          <DialogFooter className="mt-1">
            <DialogClose asChild>
              <Button variant="ghost" disabled={pending}>
                Cancel
              </Button>
            </DialogClose>
            <Button type="submit" loading={pending}>
              {editing ? 'Save changes' : 'Add library'}
            </Button>
          </DialogFooter>
        </form>
        <FolderBrowserDialog
          open={browsing}
          onOpenChange={setBrowsing}
          exclude={values.paths}
          initialPath={null}
          onSelect={(path) => {
            set('paths', [...values.paths.filter((p) => p !== path), path]);
            if (!values.name.trim()) {
              const base = path.split('/').filter(Boolean).pop();
              if (base) set('name', base.charAt(0).toUpperCase() + base.slice(1));
            }
          }}
        />
      </DialogContent>
    </Dialog>
  );
}
