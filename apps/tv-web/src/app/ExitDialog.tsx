import { LogOut } from 'lucide-react';
import { useState } from 'react';
import { FocusGroup } from '../focus/Focusable';
import { PRIORITY } from '../lib/remote';
import { exitApp, runtime } from '../platform/runtime';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { useToast } from '../ui/Toast';
import { useRemoteKeys } from './navigation';

/**
 * "Leave ViauCloudy?": Samsung and LG both require Back on an app's first screen to exit or to ask. Exit calls
 * `tizen.application.getCurrentApplication().exit()` / `PalmSystem.platformBack()`; a browser tab cannot be closed
 * by a page, so the preview says so.
 */
export function ExitDialog({ onClose }: { onClose: () => void }) {
  const toast = useToast();
  return (
    <Dialog title="Leave ViauCloudy?" onClose={onClose} initialFocusKey="exit-cancel" testId="exit-dialog">
      <p className="t-body-lg t-muted" style={{ margin: '20px 0 0' }}>
        Your place in everything you’re watching is saved.
      </p>
      <FocusGroup className="row dialog-actions" focusKey="exit-actions">
        <Button focusKey="exit-cancel" label="Keep watching" variant="primary" size="lg" onPress={onClose} />
        <Button
          focusKey="exit-confirm"
          label="Exit"
          icon={LogOut}
          size="lg"
          onPress={() => {
            if (!exitApp(runtime)) {
              onClose();
              toast('Close this browser tab to leave the app.');
            }
          }}
          testId="exit-confirm"
        />
      </FocusGroup>
    </Dialog>
  );
}

/**
 * Back as the last resort of a screen outside the router (the first-run server screen): `onBack` may take it
 * (returns true), otherwise the exit prompt opens. Auto-repeat of a held Back is one press.
 */
export function useExitOnBack(onBack?: () => boolean): { exitOpen: boolean; closeExit: () => void } {
  const [exitOpen, setExitOpen] = useState(false);
  useRemoteKeys(
    (key, event) => {
      if (key !== 'back') return false;
      if (event.repeat) return true;
      if (onBack?.()) return true;
      setExitOpen(true);
      return true;
    },
    { priority: PRIORITY.fallback },
  );
  return { exitOpen, closeExit: () => setExitOpen(false) };
}
