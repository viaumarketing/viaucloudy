import { remoteKeyOf, type RemoteKey } from '../platform/keys';

/**
 * One window `keydown` listener for the whole app (capture phase, so it runs before the spatial navigation's own
 * listener): it maps the key (`remoteKeyOf`) and offers it to the registered handlers, highest priority first and,
 * within a priority, the most recently registered first (an overlay that opens later sits above its screen).
 * A handler that returns true consumes the key: the event stops there and the spatial navigation never sees it.
 *
 * Handlers also receive keys the remote mapping does not know (`key` null) — the on-screen keyboard uses that for
 * typing on a hardware keyboard. Pure DOM, no React (unit tested); `useRemoteKeys` binds it to components.
 */
export type RemoteHandler = (key: RemoteKey | null, event: KeyboardEvent) => boolean | void;

interface Layer {
  id: number;
  priority: number;
  handler: RemoteHandler;
}

/** Priorities of the built-in layers. Screens use the default 0. */
export const PRIORITY = {
  /** The app's last resort: Back → previous screen / exit prompt. */
  fallback: -100,
  screen: 0,
  /** Hardware-keyboard typing into the focused text field. */
  typing: 50,
  /** Modal dialogs (PIN pad, exit prompt, confirmations). */
  dialog: 100,
} as const;

export class RemoteDispatcher {
  private layers: Layer[] = [];
  private nextId = 1;

  /** Registers a handler; returns the function that removes it. */
  add(handler: RemoteHandler, priority: number = PRIORITY.screen): () => void {
    const layer: Layer = { id: this.nextId++, priority, handler };
    this.layers.push(layer);
    return () => {
      this.layers = this.layers.filter((l) => l !== layer);
    };
  }

  /** Offers the event to the handlers; true when one consumed it. */
  dispatch(event: KeyboardEvent): boolean {
    const key = remoteKeyOf(event);
    const ordered = [...this.layers].sort((a, b) => b.priority - a.priority || b.id - a.id);
    for (const layer of ordered) {
      if (layer.handler(key, event) === true) return true;
    }
    return false;
  }

  /** Attaches the window listener (capture phase). Returns the detach function. */
  listen(target: Pick<Window, 'addEventListener' | 'removeEventListener'> = window): () => void {
    const onKeyDown = (event: KeyboardEvent) => {
      if (this.dispatch(event)) {
        event.preventDefault();
        event.stopPropagation();
      } else if (remoteKeyOf(event) === 'back') {
        // Never let Backspace / Escape reach the browser (history navigation, leaving fullscreen).
        event.preventDefault();
      }
    };
    target.addEventListener('keydown', onKeyDown, true);
    return () => target.removeEventListener('keydown', onKeyDown, true);
  }

  get size(): number {
    return this.layers.length;
  }
}

export const remote = new RemoteDispatcher();
