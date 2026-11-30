'use client';

import {
  formatRelativeTime,
  useAdminCollection,
  useAdminCollections,
  useAdminCreateCollection,
  useAdminDeleteCollection,
  useAdminUpdateCollection,
} from '@viaucloudy/app-core';
import type { AdminCollection } from '@viaucloudy/contracts';
import { House, Layers, Plus } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import {
  Alert,
  Badge,
  Button,
  ConfirmDialog,
  DataTable,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  EmptyState,
  ErrorState,
  FormField,
  Input,
  Skeleton,
  Switch,
  Textarea,
  useToast,
  type DataTableColumn,
} from '@/components/ui';
import { describeError } from '@/lib/errors';
import { AdminPage, PosterThumb } from '../admin-ui';
import { TitlePicker, type PickedTitle } from './title-picker';

/** Admin → Collections: curated rows ("Weekend Watch Party") with their titles in order. */
export function CollectionsView() {
  const collections = useAdminCollections();
  const [editing, setEditing] = useState<{ id: string | null } | null>(null);
  const [deleting, setDeleting] = useState<AdminCollection | null>(null);
  const remove = useAdminDeleteCollection();
  const { success, error } = useToast();
  const list = collections.data ?? [];

  const columns: Array<DataTableColumn<AdminCollection>> = [
    {
      id: 'name',
      header: 'Collection',
      rowHeader: true,
      sortable: true,
      sortValue: (c) => c.name,
      cell: (c) => (
        <div className="flex items-center gap-3">
          <PosterThumb imageKey={c.poster} title={c.name} size="sm" />
          <div className="min-w-0">
            <button
              type="button"
              onClick={() => setEditing({ id: c.id })}
              className="focus-ring block truncate rounded text-left font-semibold text-fg hover:underline"
            >
              {c.name}
            </button>
            {c.description && <p className="max-w-md truncate text-xs font-normal text-muted">{c.description}</p>}
          </div>
        </div>
      ),
    },
    {
      id: 'titles',
      header: 'Titles',
      align: 'right',
      sortable: true,
      sortValue: (c) => c.titleCount,
      cell: (c) => <span className="tabular-nums">{c.titleCount}</span>,
    },
    {
      id: 'home',
      header: 'Home page',
      className: 'hidden sm:table-cell',
      cell: (c) =>
        c.showOnHome ? (
          <Badge variant="success" size="sm">
            <House aria-hidden="true" />
            Row on home
          </Badge>
        ) : (
          <span className="text-muted">—</span>
        ),
    },
    {
      id: 'kind',
      header: 'Source',
      className: 'hidden md:table-cell',
      cell: (c) => <span className="text-muted">{c.kind === 'tmdb' ? 'From TMDB' : 'Made here'}</span>,
    },
    {
      id: 'order',
      header: 'Order',
      align: 'right',
      sortable: true,
      sortValue: (c) => c.sortOrder,
      className: 'hidden md:table-cell',
      cell: (c) => <span className="tabular-nums text-muted">{c.sortOrder}</span>,
    },
    {
      id: 'updated',
      header: 'Updated',
      className: 'hidden lg:table-cell',
      cell: (c) => <span className="text-xs text-muted">{formatRelativeTime(c.updatedAt)}</span>,
    },
    {
      id: 'actions',
      header: <span className="sr-only">Actions</span>,
      align: 'right',
      cell: (c) => (
        <div className="flex justify-end gap-1">
          <Button size="sm" variant="secondary" onClick={() => setEditing({ id: c.id })} aria-label={`Edit ${c.name}`}>
            Edit
          </Button>
          <Button size="sm" variant="ghost" className="text-danger hover:text-danger" onClick={() => setDeleting(c)} aria-label={`Delete ${c.name}`}>
            Delete
          </Button>
        </div>
      ),
    },
  ];

  return (
    <AdminPage
      title="Collections"
      description="Hand-picked rows of titles. Collections shown on the home page appear as rows in the sort order."
      actions={
        <Button leftIcon={<Plus aria-hidden="true" />} onClick={() => setEditing({ id: null })}>
          New collection
        </Button>
      }
    >
      {collections.isError && list.length === 0 ? (
        <ErrorState error={collections.error} onRetry={() => void collections.refetch()} />
      ) : !collections.isPending && list.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border-strong">
          <EmptyState
            icon={<Layers aria-hidden="true" />}
            title="No collections yet"
            description="Group titles for a theme, a season or an event, and show them as a row on the home page."
            action={
              <Button leftIcon={<Plus aria-hidden="true" />} onClick={() => setEditing({ id: null })}>
                New collection
              </Button>
            }
          />
        </div>
      ) : (
        <DataTable
          caption="Collections"
          columns={columns}
          data={list}
          rowKey={(c) => c.id}
          loading={collections.isPending}
          defaultSort={{ columnId: 'order', direction: 'asc' }}
        />
      )}

      <CollectionDialog editing={editing} onClose={() => setEditing(null)} />
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => !open && setDeleting(null)}
        title={`Delete ${deleting?.name ?? 'collection'}?`}
        description="The row disappears from the home page. The titles themselves stay in the catalog."
        confirmLabel="Delete collection"
        variant="danger"
        loading={remove.isPending}
        onConfirm={() => {
          const target = deleting;
          if (!target) return;
          remove.mutate(target.id, {
            onSuccess: () => {
              setDeleting(null);
              success(`${target.name} deleted`);
            },
            onError: (err) => {
              setDeleting(null);
              error('The collection was not deleted', describeError(err).message);
            },
          });
        }}
      />
    </AdminPage>
  );
}

interface CollectionFormValues {
  name: string;
  description: string;
  showOnHome: boolean;
  sortOrder: string;
  titles: PickedTitle[];
}

const emptyForm = (): CollectionFormValues => ({ name: '', description: '', showOnHome: true, sortOrder: '0', titles: [] });

function CollectionDialog({ editing, onClose }: { editing: { id: string | null } | null; onClose: () => void }) {
  const open = editing !== null;
  const id = editing?.id ?? null;
  const detail = useAdminCollection(id, { enabled: open && !!id });
  const create = useAdminCreateCollection();
  const update = useAdminUpdateCollection();
  const { success } = useToast();
  const [values, setValues] = useState<CollectionFormValues>(emptyForm);
  const [errors, setErrors] = useState<{ name?: string; sortOrder?: string }>({});
  const [formError, setFormError] = useState<string | null>(null);
  const pending = create.isPending || update.isPending;

  useEffect(() => {
    if (!open) return;
    setErrors({});
    setFormError(null);
    if (!id) setValues(emptyForm());
  }, [open, id]);
  const loaded = detail.data;
  useEffect(() => {
    if (!open || !id || !loaded || loaded.id !== id) return;
    setValues({
      name: loaded.name,
      description: loaded.description ?? '',
      showOnHome: loaded.showOnHome,
      sortOrder: String(loaded.sortOrder),
      titles: loaded.titles.map((t) => ({ id: t.id, title: t.title, year: t.year, type: t.type, poster: t.poster })),
    });
  }, [open, id, loaded]);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const found: typeof errors = {};
    if (!values.name.trim()) found.name = 'Give the collection a name.';
    else if (values.name.trim().length > 100) found.name = 'Use at most 100 characters.';
    if (!/^-?\d+$/.test(values.sortOrder.trim()) || Math.abs(Number(values.sortOrder)) > 100_000) {
      found.sortOrder = 'Use a whole number (lower numbers come first).';
    }
    setErrors(found);
    if (Object.keys(found).length) return;
    const input = {
      name: values.name.trim(),
      description: values.description.trim() || null,
      showOnHome: values.showOnHome,
      sortOrder: Number(values.sortOrder),
      titleIds: values.titles.map((t) => t.id),
    };
    const done = (name: string) => {
      success(id ? `${name} saved` : `${name} created`);
      onClose();
    };
    const onError = (err: unknown) => setFormError(describeError(err).message);
    if (id) update.mutate({ id, input }, { onSuccess: (c) => done(c.name), onError });
    else create.mutate(input, { onSuccess: (c) => done(c.name), onError });
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !next && !pending && onClose()}>
      <DialogContent size="xl">
        <DialogHeader>
          <DialogTitle>{id ? 'Edit collection' : 'New collection'}</DialogTitle>
          <DialogDescription>Collections are shown as rows to every profile allowed to see their titles.</DialogDescription>
        </DialogHeader>
        {id && detail.isPending ? (
          <div className="grid gap-3" aria-busy="true">
            <Skeleton className="h-11" />
            <Skeleton className="h-20" />
            <Skeleton className="h-40" />
          </div>
        ) : id && detail.isError ? (
          <ErrorState size="sm" error={detail.error} onRetry={() => void detail.refetch()} />
        ) : (
          <form onSubmit={submit} noValidate className="grid gap-5">
            {formError && (
              <Alert variant="danger" title="The collection was not saved">
                {formError}
              </Alert>
            )}
            <div className="grid gap-5 sm:grid-cols-[1fr_8rem]">
              <FormField label="Name" required error={errors.name}>
                <Input value={values.name} onChange={(e) => setValues((v) => ({ ...v, name: e.target.value }))} maxLength={100} />
              </FormField>
              <FormField label="Sort order" error={errors.sortOrder}>
                <Input
                  value={values.sortOrder}
                  inputMode="numeric"
                  onChange={(e) => setValues((v) => ({ ...v, sortOrder: e.target.value.replace(/[^\d-]/g, '') }))}
                />
              </FormField>
            </div>
            <FormField label="Description">
              <Textarea
                rows={2}
                value={values.description}
                maxLength={1000}
                onChange={(e) => setValues((v) => ({ ...v, description: e.target.value }))}
              />
            </FormField>
            <Switch
              label="Show on the home page"
              description="As a row, ordered by sort order."
              checked={values.showOnHome}
              onCheckedChange={(showOnHome) => setValues((v) => ({ ...v, showOnHome }))}
            />
            <TitlePicker value={values.titles} onChange={(titles) => setValues((v) => ({ ...v, titles }))} />
            <DialogFooter>
              <DialogClose asChild>
                <Button variant="ghost" disabled={pending}>
                  Cancel
                </Button>
              </DialogClose>
              <Button type="submit" loading={pending}>
                {id ? 'Save collection' : 'Create collection'}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
