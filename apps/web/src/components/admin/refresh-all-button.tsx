'use client';

import { useRefreshAllMetadata, useSystemInfo } from '@viaucloudy/app-core';
import { RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { Alert, Button, Checkbox, ConfirmDialog, useToast, type ButtonProps } from '@/components/ui';
import { describeError } from '@/lib/errors';

/** "Refresh all metadata": queues a metadata refresh of every title (optionally overwriting locked titles). */
export function RefreshAllMetadataButton({
  variant = 'secondary',
  size = 'md',
}: {
  variant?: ButtonProps['variant'];
  size?: ButtonProps['size'];
}) {
  const [open, setOpen] = useState(false);
  const [force, setForce] = useState(false);
  const refresh = useRefreshAllMetadata();
  const system = useSystemInfo();
  const { success, error } = useToast();
  const noKeys = system.data ? !system.data.metadata.tmdb && !system.data.metadata.tvdb : false;
  return (
    <>
      <Button
        variant={variant}
        size={size}
        leftIcon={<RefreshCw aria-hidden="true" />}
        onClick={() => {
          setForce(false);
          setOpen(true);
        }}
      >
        Refresh all metadata
      </Button>
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title="Refresh all metadata?"
        description="Every title is looked up again on TMDB / TheTVDB in the background. Posters and descriptions update over the next minutes."
        confirmLabel="Refresh all"
        loading={refresh.isPending}
        onConfirm={() =>
          refresh.mutate(
            { force },
            {
              onSuccess: (res) => {
                setOpen(false);
                success('Metadata refresh queued', `${res.queued.toLocaleString('en')} titles will be refreshed.`);
              },
              onError: (err) => {
                setOpen(false);
                error('The refresh did not start', describeError(err).message);
              },
            },
          )
        }
      >
        <div className="grid gap-3">
          {noKeys && (
            <Alert variant="warning" title="No metadata keys yet">
              Without a TMDB or TheTVDB key titles stay unmatched. Add a key in Settings → Metadata first.
            </Alert>
          )}
          <Checkbox
            label="Also overwrite titles you edited (locked)"
            description="Off: locked titles only get empty fields filled in."
            checked={force}
            onCheckedChange={setForce}
          />
        </div>
      </ConfirmDialog>
    </>
  );
}
